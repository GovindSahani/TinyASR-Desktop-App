# TinyASR Desktop App

A work-in-progress Windows desktop application for local, offline speech-to-text using TinyASR. The project aims to provide a lightweight desktop interface for recording, transcribing and exporting audio in English, Hindi and Marathi.

## Status

**Project milestones**

- [x] Compile TinyASR's Rust inference library.
- [x] Load downloaded model files and Silero VAD.
- [x] Build a standalone Windows command-line executable.
- [x] Verify English transcription with a local WAV recording.
- [ ] Verify Hindi and Marathi transcription with representative speech.
- [x] Set up Electron, React and sandboxed IPC.
- [x] Verify English file transcription from the desktop UI.
- [x] Implement audio/video import and automatic format conversion (Phase 4; manual verification pending).
- [x] Implement live microphone transcription (Phase 5; manually verified).
- [x] Add TXT/SRT export (Phase 6; desktop verification pending).
- [ ] Add model download management and Windows packaging.

## Architecture

- `engine/` — upstream [TinyASR Rust library](https://github.com/dkaraush/tinyasr), planned as a Git submodule.
- `cli/` — application-specific Rust command-line wrapper for native inference.
- `desktop/` - Electron application, React interface and native process integration.
- `models/` — locally downloaded model files (not tracked in Git).
- `scripts/` — development utilities for testing.

The Electron main process prepares media via FFmpeg when necessary, runs the native inference executable, and passes progress and results to the React renderer through IPC. For live speech it starts a persistent TinyASR session and streams raw microphone PCM to the executable over its standard input.

## Getting started

Requirements: Windows, Git and a stable Rust toolchain supporting Rust 2024 edition. Clone the repository recursively, or initialize its submodules with `git submodule update --init --recursive` after cloning.

Download and decompress the following `.gz` files into a local `models` folder from the [official model repository](https://huggingface.co/TelegramMessenger/TinyASR/tree/main/models):

| Archive | Decompressed file | Purpose |
|---|---|---|
| `en-ru-uk.tzf.gz` | `en-ru-uk.tzf` | English, Russian, Ukrainian |
| `hi-mr-ur.tzf.gz` | `hi-mr-ur.tzf` | Hindi, Marathi, Urdu |
| `silero_vad.onnx.gz` | `silero_vad.onnx` | Voice activity detection |

Use model versions compatible with the pinned engine revision (API version 10 at the time of this prototype).

In PowerShell at the project root, build and run:

```powershell
cargo build --release --offline --manifest-path .\cli\Cargo.toml
.\scripts\make-test-audio.ps1
.\cli\target\release\tinyasr-cli.exe .\models\en-ru-uk.tzf .\models\silero_vad.onnx en .\cli\tests\english.wav
```

If PowerShell script execution is restricted, use an existing 16-bit PCM mono WAV file recorded at 16,000 Hz instead of the generated sample.

For usage and current limitations, see [the CLI documentation](cli/README.md). Models and personal audio are excluded from Git. 

## Desktop development

Install Node.js and ensure the native CLI and models above are available. From the project root:

```powershell
cd desktop
npm install
npm run dev
```

In a second terminal, from the project root:

```powershell
cd desktop
npm run electron
```

In the desktop window, browse for a recording, choose the spoken language, and press **Transcribe file**. Hindi and Marathi are selectable, but recognition quality is still awaiting testing.

### Phase 4: Audio and video conversion

Install FFmpeg for formats other than compatible WAV recordings. In PowerShell:

```powershell
winget install --id Gyan.FFmpeg -e
```

Restart the terminal and Electron after installation, and check that `ffmpeg -version` works. Alternatively, set the `TINYASR_FFMPEG_PATH` environment variable to the full path of `ffmpeg.exe` before launching Electron.

Supported file extensions:

- Audio: WAV, MP3, M4A, AAC, FLAC, OGG, OPUS, WMA, AIFF, AIF.
- Video: MP4, MKV, MOV, WEBM, AVI, M4V, MPEG, MPG, 3GP.

Actual decoding support depends on the installed FFmpeg build and the file codecs. A file must contain an audio track. If the selected WAV is already compatible (16-bit PCM, mono, 16 kHz), the app passes it directly to TinyASR without needing FFmpeg. Otherwise, FFmpeg decodes the first audio track to a temporary WAV in the required format. No network input protocols are enabled for conversion. The original file is not modified, and the app attempts to remove the temporary WAV after use, including when transcription fails. The reported processing time includes conversion.

To verify Phase 4, create additional test recordings from the existing speech sample (run these from the project root after installing FFmpeg):

```powershell
ffmpeg -n -i .\cli\tests\english.wav .\cli\tests\english.mp3
ffmpeg -n -i .\cli\tests\english.wav -ar 44100 -ac 2 .\cli\tests\english-stereo.wav
ffmpeg -n -f lavfi -i color=c=black:s=320x240:r=15 -i .\cli\tests\english.wav -c:v libx264 -c:a aac -shortest .\cli\tests\english.mp4
```

Transcribe the original WAV, MP3, stereo WAV and MP4 in the desktop UI with English selected. The recognized text should be broadly consistent. Confirm that the original WAV goes directly to transcription, converted inputs show the preparing-audio stage, and a video without audio produces an informative error. Converted speech may differ slightly due to compression or resampling.

### Phase 5: Live microphone transcription

Rebuild the CLI with `cargo build --release --offline --manifest-path .\cli\Cargo.toml`, then restart Electron. In the app, switch to **Microphone**, select English, Hindi or Marathi, and click **Start listening**. Speak naturally after the status changes to **Listening**. The input meter responds to your voice, and provisional words appear in muted text until TinyASR commits them. Click **Stop listening** to flush the remaining audio and finalize the transcript. When the microphone is idle, **Clear** resets the transcript, timer, meter and status message without changing the selected language or file transcription.

The renderer uses an AudioWorklet at 16 kHz to convert microphone samples to signed 16-bit mono PCM, forwarding roughly 200 ms chunks over the preload IPC bridge. Electron sends those chunks to one native TinyASR `Session` using the CLI's `--stream` mode. The engine reports provisional and committed words incrementally; stopping closes stdin, allowing it to finish. No audio file or FFmpeg conversion is required for this mode, and audio is not uploaded or saved. The default Windows microphone is used, and the app must be allowed to access it in Windows privacy settings.

The engine uses its low-CPU streaming option. Latency and recognition accuracy depend on the device, language and voice activity detection. If the local engine cannot keep up, the app stops the session with an explanatory error rather than growing an unlimited audio queue.

Manual verification:

1. Start an English microphone session and check that the meter responds and text appears before stopping.
2. Speak a short sentence and stop immediately; verify that the last words are finalized and the microphone is released.
3. Start a second session, check that the previous transcript is cleared, and try Hindi and Marathi with the appropriate spoken language selected.
4. Test microphone permission errors, cancellation during startup, and closing the app while listening.
5. Switch back to **File** and confirm that a WAV or MP3 still transcribes correctly.

The streaming CLI has been smoke-tested by feeding PCM from the existing English WAV sample through the live process interface. The desktop microphone workflow and Clear button have also been manually verified.

### Phase 6: Transcript export

Rebuild the CLI with `cargo build --release --offline --manifest-path .\cli\Cargo.toml` and restart Electron. After a file is transcribed, or after clicking **Stop listening** and waiting for a microphone session to finish, use **Export TXT** or **Export SRT** in the transcript panel. Choose a location in the Windows Save As dialog. Cancelling the dialog leaves the transcript untouched. Exports are UTF-8 and remain local; the original media is not modified.

- TXT contains the complete finalized transcript as plain text.
- SRT contains numbered subtitle cues constructed from TinyASR's word-level timestamps (seconds from the beginning of the recording), grouped at sentence boundaries, pauses and readable lengths. Timing accuracy depends on the model; it is not a forced alignment with the original recording.
- For live sessions timestamps are relative to the captured microphone audio, not the wall clock. The app does not save a microphone recording.

Export is disabled until there is a completed, nonempty transcript. The **Clear** button in either mode resets that mode's transcript and timings, leaving the selected language and other mode untouched. In File mode it also clears the selected recording without deleting the original file or any exported transcripts.

Manual verification:

1. Transcribe an audio file, export TXT, and open the saved file. Compare it with the transcript in the app.
2. Export SRT from an audio/video file; open it in a media player alongside the original recording and check synchronization.
3. Repeat with a completed microphone session. Check that both export buttons are disabled while listening and after clearing.
4. Cancel a Save As dialog and confirm that the transcript remains visible and export is still available.
5. Try Hindi or Marathi and confirm that the exported files preserve Devanagari text.

Run the protocol and export unit tests from the project root with `node --test .\desktop\electron\transcript-export.test.cjs`. Save personal transcripts outside the repository to avoid committing them.

## Development workflow

Before starting a new phase, verify the current phase, review pending Git changes, commit the tested implementation, and push it to GitHub. Keep model weights, personal recordings, generated binaries, dependencies, and locally installed AI skill files out of commits.

## Credits

This project builds an application around the existing open-source TinyASR inference library by its upstream contributors, rather than implementing the speech recognition model itself. The original engine carries its own Apache-2.0 license. Model files are provided separately by the upstream model repository; consult its terms before redistributing them.
