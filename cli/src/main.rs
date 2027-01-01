use std::{
    env,
    fs::File,
    io::{self, BufReader, Read, Seek, SeekFrom, Write},
    path::Path,
    process::ExitCode,
    time::Instant,
};
use tinyasr::{DEFAULT_BEAM, Event, Models, Options, SAMPLE_RATE, Session, Transcription, Word};

const USAGE: &str = "Usage: tinyasr-cli <model.tzf> <silero_vad.onnx> <language> <audio.wav|--stream> [threads] [--timed]\n\nAudio: 16-bit PCM WAV, mono, 16000 Hz.\n--stream: raw signed 16-bit little-endian mono PCM at 16000 Hz on stdin; close stdin to finish.\n--timed: emit the words-v1 protocol with word timestamps.\nLanguage: one code supported by the model, e.g. en, hi, mr.\nThreads: optional positive integer (default: up to 4).\nTranscript is printed to stdout; diagnostics go to stderr.";

struct Wav {
    reader: BufReader<File>,
    remaining: u64,
}

fn le_u16(bytes: &[u8]) -> u16 {
    u16::from_le_bytes([bytes[0], bytes[1]])
}
fn le_u32(bytes: &[u8]) -> u32 {
    u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
}

impl Wav {
    fn open(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Cannot open WAV: {e}"))?;
        let file_len = file.metadata().map_err(|e| e.to_string())?.len();
        let mut reader = BufReader::new(file);
        let mut header = [0; 12];
        reader
            .read_exact(&mut header)
            .map_err(|e| format!("Invalid WAV header: {e}"))?;
        if &header[..4] != b"RIFF" || &header[8..] != b"WAVE" {
            return Err("Expected a RIFF/WAVE audio file.".into());
        }
        let riff_end = 8 + u64::from(le_u32(&header[4..8]));
        if riff_end < 12 || riff_end > file_len {
            return Err("Truncated or invalid RIFF container.".into());
        }
        let mut format = None;
        let mut data = None;
        while reader.stream_position().map_err(|e| e.to_string())? + 8 <= riff_end {
            let mut chunk = [0; 8];
            reader.read_exact(&mut chunk).map_err(|e| e.to_string())?;
            let size = u64::from(le_u32(&chunk[4..]));
            let start = reader.stream_position().map_err(|e| e.to_string())?;
            let end = start + size + size % 2;
            if end > riff_end {
                return Err("Truncated WAV chunk.".into());
            }
            match &chunk[..4] {
                b"fmt " if format.is_none() => {
                    if size < 16 {
                        return Err("Invalid WAV format chunk.".into());
                    }
                    let mut fmt = [0; 16];
                    reader.read_exact(&mut fmt).map_err(|e| e.to_string())?;
                    format = Some((
                        le_u16(&fmt[..2]),
                        le_u16(&fmt[2..4]),
                        le_u32(&fmt[4..8]),
                        le_u16(&fmt[12..14]),
                        le_u16(&fmt[14..16]),
                    ));
                }
                b"data" if data.is_none() => data = Some((start, size)),
                _ => {}
            }
            if format.is_some() && data.is_some() {
                break;
            }
            reader
                .seek(SeekFrom::Start(end))
                .map_err(|e| e.to_string())?;
        }
        let (encoding, channels, rate, alignment, bits) =
            format.ok_or("WAV is missing its format chunk.")?;
        if encoding != 1 || channels != 1 || rate != SAMPLE_RATE || alignment != 2 || bits != 16 {
            return Err(format!(
                "Expected 16-bit PCM mono WAV at {SAMPLE_RATE} Hz; got encoding {encoding}, {channels} channel(s), {rate} Hz, {bits} bits."
            ));
        }
        let (start, remaining) = data.ok_or("WAV is missing its audio data chunk.")?;
        if remaining == 0 || remaining % 2 != 0 {
            return Err("WAV has empty or incomplete PCM samples.".into());
        }
        reader
            .seek(SeekFrom::Start(start))
            .map_err(|e| e.to_string())?;
        Ok(Self { reader, remaining })
    }

    fn read_samples(&mut self, bytes: &mut [u8], samples: &mut Vec<f32>) -> io::Result<()> {
        let count = self.remaining.min(bytes.len() as u64) as usize;
        self.reader.read_exact(&mut bytes[..count])?;
        self.remaining -= count as u64;
        samples.clear();
        samples.extend(
            bytes[..count]
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0),
        );
        Ok(())
    }
}

fn write_words(out: &mut impl Write, words: Vec<Word>, wrote: &mut bool) -> io::Result<()> {
    for word in words {
        if *wrote && !word.join {
            write!(out, " ")?;
        }
        write!(out, "{}", word.text)?;
        *wrote = true;
    }
    out.flush()
}

// Streaming stdout is a line protocol: ready, commit<TAB>text,
// partial<TAB>text, replace<TAB>text. Partial text replaces itself;
// commit text is appended. Preserve word joining across event boundaries.
fn stream_text(words: impl IntoIterator<Item = Word>, wrote: &mut bool) -> String {
    let mut text = String::new();
    for word in words {
        if *wrote && !word.join {
            text.push(' ');
        }
        text.push_str(&word.text.replace(['\r', '\n', '\t'], " "));
        *wrote = true;
    }
    text
}

// words-v1: event followed by repeating tab-separated groups of
// start seconds, end seconds, join (0/1), and word text.
fn write_timed_words(
    out: &mut impl Write,
    event: &str,
    words: impl IntoIterator<Item = Word>,
) -> io::Result<()> {
    write!(out, "{event}")?;
    for word in words {
        write!(
            out,
            "\t{}\t{}\t{}\t{}",
            word.start,
            word.end,
            u8::from(word.join),
            word.text
                .replace('\\', "\\\\")
                .replace('\r', "\\r")
                .replace('\n', "\\n")
                .replace('\t', "\\t")
        )?;
    }
    writeln!(out)
}

fn write_events(
    out: &mut impl Write,
    events: Vec<Event>,
    wrote: &mut bool,
    timed: bool,
) -> io::Result<()> {
    for event in events {
        if timed {
            match event {
                Event::Commit(words) => write_timed_words(out, "commit", words)?,
                Event::Partial { open, tail } => {
                    write_timed_words(out, "partial", open.into_iter().chain(tail))?
                }
                Event::Replace(words) => write_timed_words(out, "replace", words)?,
                Event::Eou { .. } => {}
            }
            continue;
        }
        match event {
            Event::Commit(words) => writeln!(out, "commit\t{}", stream_text(words, wrote))?,
            Event::Partial { open, tail } => {
                let mut partial_wrote = *wrote;
                writeln!(
                    out,
                    "partial\t{}",
                    stream_text(open.into_iter().chain(tail), &mut partial_wrote)
                )?;
            }
            Event::Replace(words) => {
                *wrote = false;
                writeln!(out, "replace\t{}", stream_text(words, wrote))?;
            }
            Event::Eou { .. } => {}
        }
    }
    out.flush()
}

fn stream(models: &Models, lang: &str, timed: bool) -> Result<(), String> {
    let mut session = Session::new(
        models,
        lang,
        Options {
            low_cpu: true,
            ..Options::default()
        },
    )?;
    let mut input = io::stdin().lock();
    let mut out = io::stdout().lock();
    writeln!(out, "{}", if timed { "ready\twords-v1" } else { "ready" })
        .and_then(|_| out.flush())
        .map_err(|e| e.to_string())?;
    let mut bytes = [0u8; 6400]; // 200 ms of 16 kHz mono PCM
    let mut wrote = false;
    loop {
        // A pipe read can split a sample. Accumulate each block, including
        // the shorter final block, rather than discarding an odd byte.
        let mut count = 0;
        while count < bytes.len() {
            match input.read(&mut bytes[count..]) {
                Ok(0) => break,
                Ok(n) => count += n,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => return Err(format!("PCM read failed: {e}")),
            }
        }
        if count % 2 != 0 {
            return Err("Incomplete 16-bit PCM sample.".into());
        }
        if count != 0 {
            let samples: Vec<f32> = bytes[..count]
                .chunks_exact(2)
                .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
                .collect();
            write_events(&mut out, session.push(&samples), &mut wrote, timed)
                .map_err(|e| e.to_string())?;
        }
        if count < bytes.len() {
            break;
        }
    }
    write_events(&mut out, session.finish(), &mut wrote, timed).map_err(|e| e.to_string())?;
    writeln!(out, "{}", if timed { "partial" } else { "partial\t" })
        .and_then(|_| out.flush())
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn run() -> Result<(), String> {
    let mut args: Vec<_> = env::args_os().skip(1).collect();
    if args.len() == 1 && (args[0] == "--help" || args[0] == "-h") {
        println!("{USAGE}");
        return Ok(());
    }
    let timed = args.last().is_some_and(|arg| arg == "--timed");
    if timed {
        args.pop();
    }
    if !(4..=5).contains(&args.len()) {
        return Err(USAGE.into());
    }
    let lang = args[2].to_str().ok_or("Language must be valid UTF-8.")?;
    let threads = match args.get(4) {
        Some(arg) => arg
            .to_str()
            .and_then(|s| s.parse::<usize>().ok())
            .filter(|&n| n > 0)
            .ok_or("Threads must be a positive integer.")?,
        None => std::thread::available_parallelism().map_or(1, |n| n.get().min(4)),
    };
    let streaming = args[3] == "--stream";
    let wav = if streaming {
        None
    } else {
        Some(Wav::open(Path::new(&args[3]))?)
    };
    let started = Instant::now();
    eprintln!("Loading TinyASR model...");
    let mut models =
        Models::load_file(&args[0], &args[1]).map_err(|e| format!("Model load failed: {e}"))?;
    models.set_threads(threads);
    if streaming {
        return stream(&models, lang, timed);
    }
    let mut wav = wav.expect("file mode has a WAV reader");
    let duration = wav.remaining as f64 / 2.0 / f64::from(SAMPLE_RATE);
    let mut transcription = Transcription::new(&models, lang, DEFAULT_BEAM)?;
    eprintln!(
        "Transcribing {duration:.2}s of audio in {} using {threads} thread(s)...",
        transcription.lang()
    );
    let mut out = io::stdout().lock();
    let mut wrote = false;
    if timed {
        writeln!(out, "words-v1").map_err(|e| e.to_string())?;
    }
    let mut bytes = [0u8; 32000];
    let mut samples = Vec::with_capacity(16000);
    while wav.remaining > 0 {
        wav.read_samples(&mut bytes, &mut samples)
            .map_err(|e| format!("Audio read failed: {e}"))?;
        transcription.push(&samples);
        for words in transcription.by_ref() {
            if timed {
                wrote |= !words.is_empty();
                write_timed_words(&mut out, "commit", words).map_err(|e| e.to_string())?;
            } else {
                write_words(&mut out, words, &mut wrote).map_err(|e| e.to_string())?;
            }
        }
    }
    transcription.finish();
    for words in transcription {
        if timed {
            wrote |= !words.is_empty();
            write_timed_words(&mut out, "commit", words).map_err(|e| e.to_string())?;
        } else {
            write_words(&mut out, words, &mut wrote).map_err(|e| e.to_string())?;
        }
    }
    if !timed {
        writeln!(out).map_err(|e| e.to_string())?;
    }
    out.flush().map_err(|e| e.to_string())?;
    if !wrote {
        eprintln!("No speech recognized.");
    }
    eprintln!("Finished in {:.2}s.", started.elapsed().as_secs_f64());
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("Error: {e}");
            ExitCode::FAILURE
        }
    }
}
