# TinyASR command-line wrapper

A dependency-free Rust executable that uses the vendored TinyASR library in `../engine` to transcribe local audio. Model files are supplied at runtime; no internet connection is needed once they are downloaded.

## Build

From the project root in PowerShell:

```powershell
cargo build --release --offline --manifest-path .\cli\Cargo.toml
```

## Test English transcription

Generate the sample locally from the project root with `.\scripts\make-test-audio.ps1` (or supply your own compatible WAV file).

```powershell
.\cli\target\release\tinyasr-cli.exe .\models\en-ru-uk.tzf .\models\silero_vad.onnx en .\cli\tests\english.wav
```

`tests/english.wav` is a synthetic Windows speech sample saying: "Hello. This is a test of offline speech recognition using Tiny A S R."

## Usage

```text
tinyasr-cli <model.tzf> <silero_vad.onnx> <language> <audio.wav|--stream> [threads] [--timed]
```

Select `en-ru-uk.tzf` for English (`en`), or `hi-mr-ur.tzf` for Hindi (`hi`), Marathi (`mr`) and their supported script variants. The language code is passed explicitly; there is no automatic language detection in this version.

For file mode, input must be 16-bit PCM mono WAV at 16,000 Hz. Convert other audio formats before passing them to the CLI. An optional positive thread count defaults to at most four logical CPUs. Plain transcript text goes to stdout; status and errors go to stderr.

## Streaming mode

Pass `--stream` instead of the WAV path. Send raw signed 16-bit little-endian, 16 kHz mono PCM (no WAV header) on stdin. The executable keeps the model and its streaming session loaded for the duration of the microphone session. Close stdin to flush the last words and terminate normally.

Stdout uses a line-based protocol (event type and text separated by a tab):

- `ready` — model and session loaded; PCM input can begin.
- `commit` — append finalized text, preserving its leading space if present.
- `partial` — replace the previous provisional text; an empty value clears it.
- `replace` — replace all finalized text if the engine requests it.

Diagnostics remain on stderr.

## Timed output for desktop export

Add `--timed` as the final argument to either mode. Electron uses this mode to retain the engine's word timings for SRT export. The default plain-text and streaming protocols remain available when the flag is omitted.

The timed protocol starts with `words-v1` in WAV mode or `ready<TAB>words-v1` in streaming mode. Each subsequent line contains an event (`commit`, `partial` or `replace`) followed by zero or more groups of four tab-separated fields: start (seconds from start of audio), end (seconds), join (0 or 1), and word text. Backslashes, carriage returns, newlines and tabs in word text are escaped as `\\`, `\r`, `\n` and `\t` respectively, preserving paragraph breaks. File mode emits only commit events; stream mode retains the semantics described above. An empty event has no trailing fields.

