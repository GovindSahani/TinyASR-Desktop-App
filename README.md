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
- [ ] Add live microphone transcription (Phase 5).
- [ ] Add TXT/SRT export.
- [ ] Add model download management and Windows packaging.

## Architecture

- `engine/` — upstream [TinyASR Rust library](https://github.com/dkaraush/tinyasr), planned as a Git submodule.
- `cli/` — application-specific Rust command-line wrapper for native inference.
- `desktop/` - Electron application, React interface and native process integration.
- `models/` — locally downloaded model files (not tracked in Git).
- `scripts/` — development utilities for testing.

The Electron main process prepares media via FFmpeg when necessary, runs the native inference executable, and passes progress and results to the React renderer through IPC. The CLI currently supports finished recordings only.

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

### Phase 5: Live microphone transcription (planned)

Unlike file transcription, this mode will capture microphone audio continuously and feed PCM chunks to a persistent TinyASR inference session, displaying recognized text as it arrives without requiring a completed recording. The current CLI needs a streaming input mode and the desktop needs microphone capture and a streaming IPC interface. TinyASR's recognition latency and when words are finalized will depend on its inference and voice activity detection behavior.

## Development workflow

Before starting a new phase, verify the current phase, review pending Git changes, commit the tested implementation, and push it to GitHub. Keep model weights, personal recordings, generated binaries, dependencies, and locally installed AI skill files out of commits.

## Credits

This project builds an application around the existing open-source TinyASR inference library by its upstream contributors, rather than implementing the speech recognition model itself. The original engine carries its own Apache-2.0 license. Model files are provided separately by the upstream model repository; consult its terms before redistributing them.
