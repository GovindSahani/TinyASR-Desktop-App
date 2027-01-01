# TinyASR Desktop App

A work-in-progress Windows desktop application for local, offline speech-to-text using TinyASR. The project aims to provide a lightweight desktop interface for recording, transcribing and exporting audio in English, Hindi and Marathi.

## Status

**Phase 1: Native inference prototype**

- [x] Compile TinyASR's Rust inference library.
- [x] Load downloaded model files and Silero VAD.
- [x] Build a standalone Windows command-line executable.
- [x] Verify English transcription with a local WAV recording.
- [ ] Verify Hindi and Marathi transcription with representative speech.
- [x] Set up Electron, React and sandboxed IPC.
- [x] Verify English file transcription from the desktop UI.
- [ ] Add microphone streaming, audio/video import and TXT/SRT export.
- [ ] Add model download management and Windows packaging.

## Architecture

- `engine/` — upstream [TinyASR Rust library](https://github.com/dkaraush/tinyasr), planned as a Git submodule.
- `cli/` — application-specific Rust command-line wrapper for native inference.
- `desktop/` - Electron application, React interface and native process integration.
- `models/` — locally downloaded model files (not tracked in Git).
- `scripts/` — development utilities for testing.

The Electron main process runs the native inference executable and passes results to a React renderer through IPC. The CLI currently supports finished recordings only.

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

In the desktop window, browse for `cli/tests/english.wav`, choose English, and press **Transcribe audio**. The file transcription interface currently accepts 16-bit PCM mono WAV at 16 kHz. Other formats, recording, and exports are not yet implemented. Hindi and Marathi are selectable, but recognition quality is still awaiting testing.

## Development workflow

Before starting a new phase, verify the current phase, review pending Git changes, commit the tested implementation, and push it to GitHub. Keep model weights, personal recordings, generated binaries, dependencies, and locally installed AI skill files out of commits.

## Credits

This project builds an application around the existing open-source TinyASR inference library by its upstream contributors, rather than implementing the speech recognition model itself. The original engine carries its own Apache-2.0 license. Model files are provided separately by the upstream model repository; consult its terms before redistributing them.
