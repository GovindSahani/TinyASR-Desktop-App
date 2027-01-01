# TinyASR Desktop App

A work-in-progress Windows desktop application for local, offline speech-to-text using TinyASR. The project provides a lightweight desktop interface for recording, transcribing and exporting audio using downloadable multilingual TinyASR models.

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
- [x] Add TXT/SRT export (Phase 6; manually verified).
- [x] Add model download management (Phase 7; manually verified).
- [x] Add portable Windows x64 packaging (Phase 8; manually verified).

## Architecture

- `engine/` — upstream [TinyASR Rust library](https://github.com/dkaraush/tinyasr), planned as a Git submodule.
- `cli/` — application-specific Rust command-line wrapper for native inference.
- `desktop/` - Electron application, React interface and native process integration.
- `models/` — locally downloaded model files (not tracked in Git).
- `scripts/` — development utilities for testing.

The Electron main process prepares media via FFmpeg when necessary, runs the native inference executable, and passes progress and results to the React renderer through IPC. For live speech it starts a persistent TinyASR session and streams raw microphone PCM to the executable over its standard input.

## Getting started

Requirements: Windows, Git and a stable Rust toolchain supporting Rust 2024 edition. Clone the repository recursively, or initialize its submodules with `git submodule update --init --recursive` after cloning.

For CLI-only development, download and decompress the following `.gz` files into a local `models` folder from the [official model repository](https://huggingface.co/TelegramMessenger/TinyASR/tree/main/models):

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

Install Node.js and build the native CLI above. Models can be downloaded from the desktop app or prepared manually as described above. From the project root:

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

In the desktop window, browse for a recording, choose the spoken language, and press **Transcribe file**. Choose any installed language pack. Recognition quality for languages beyond the manually verified English workflow is still awaiting testing.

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

### Phase 7: Model download and management

Restart Electron and open the **Models** tab. The library contains all 37 speech packs in the pinned TinyASR engine version-10 manifest, spanning 73 base-language codes and 94 language/script/dialect options, plus the shared Silero VAD file. The catalogue and file sizes are bundled in the desktop app, so browsing does not require an internet connection.

| Example pack | Included languages | Download |
|---|---|---:|
| English, Russian, Ukrainian | English, Russian, Ukrainian | 31.9 MiB |
| Hindi, Marathi, Urdu | Hindi, Marathi, Urdu (including Devanagari options) | 30.4 MiB |
| French, German | French, German | 30.8 MiB |
| Voice activity detection (Silero VAD) | Required by all languages | 1.8 MiB |

Packs group languages sharing the same model file, so installing one pack makes all of its language options available. The **Search** field matches language names, variants, codes and model filenames; filters show all, installed or available packs. File and Microphone language selectors group installed options separately from options available to download.

- **Download** installs the selected unpacked model from Hugging Face. If a speech pack needs the shared voice detection model, it is installed first.
- **Cancel download** stops the current transfer; a dependency that already finished installing remains available.
- **Repair** replaces a damaged or unverified file only after the new download passes validation.
- **Remove** asks for confirmation and deletes only the selected unpacked model and its verification metadata. Removing VAD disables transcription for all languages until it is reinstalled.
- **Refresh** rechecks the local files, including changes made outside the app.

The catalogue in `desktop/electron/model-catalog.json` is based on the local upstream `engine/models.json` manifest and the exact Git LFS archive sizes and SHA-256 digests published in [TinyASR's initial Hugging Face release](https://huggingface.co/TelegramMessenger/TinyASR/tree/444b8ff30da9237f4b0e9532bf483d158dde40cb/models). The app downloads from that immutable revision, rather than following a moving branch. Optional automatic language detection (TinyLID) and paragraph formatting (TinyPar) are not used by the current CLI and are not offered as speech packs.

The app verifies the compressed download size and SHA-256 digest while streaming gzip decompression into a bounded temporary file. It then moves the verified model into the project-root `models/` folder during development, or `%APPDATA%\TinyASR Desktop\models` when packaged. The original English, Hindi/Marathi and VAD files are recognized from their known decoded hashes; newly downloaded packs receive local verification metadata containing the decoded hash and size. These files are used to check model integrity offline during refresh and before inference. Manually copied additional model files without verification metadata will be marked for repair. No second compressed copy is saved, and previous manually downloaded `.gz` archives are left untouched. The displayed model storage total counts unpacked model files only.

Both File and Microphone modes require the selected speech pack plus VAD. Model management is blocked during transcription so files cannot be removed while in use. Internet access is needed only to download or repair models; transcription and exports remain local. New upstream releases are not automatically added; catalogue updates should be reviewed alongside engine compatibility.

Manual verification:

1. Open Models and confirm the two previously installed language packs and VAD show Installed (about 79.5 MiB of unpacked model data).
2. Search for French or German and download their shared pack. Verify progress, installation and that both languages appear under Installed language packs in File and Microphone.
3. Cancel a download of another missing pack and confirm that it remains missing; retry.
4. Transcribe representative speech with a newly installed language in both modes. Check language variants where applicable.
5. Remove a newly downloaded pack and verify that each of its languages is unavailable until it is reinstalled. If testing shared VAD removal, keep a backup and ensure internet access.
6. Restart the app and verify newly installed models remain available offline.

Run the model-management and transcript-export tests from the project root:

```powershell
node --test desktop/electron/models.test.cjs desktop/electron/transcript-export.test.cjs
```

### Phase 8: Windows portable application

Build on a Windows x64 machine with Node.js, Rust (including `x86_64-pc-windows-msvc`), the MSVC build tools and the project's Git submodule checked out. From the project root:

```powershell
cd desktop
npm install
npm run package:win
```

The package command builds the React production UI, compiles the native TinyASR CLI in release mode with a statically linked CRT, copies the installed Electron runtime and creates a new release folder:

```text
desktop/out/TinyASR-Desktop-0.1.0-win-x64/
  TinyASR Desktop.exe
  START-HERE.txt
  resources/
    app/        (compiled UI and Electron code)
    bin/        (native TinyASR engine executable)
    licenses/   (third-party notices)
  ...           (remaining Electron runtime files)
```

Run `TinyASR Desktop.exe` directly with the entire release folder intact. No Vite server, Node.js or Rust installation is needed on the target computer. This is a **portable, unsigned Windows x64 preview**, not a single-file executable or an installation wizard. For distribution, ZIP the entire release folder and have recipients extract it before launching. The executable has not yet been rebranded with a custom Windows icon or signed. Rebuilding preserves earlier release folders by adding a numbered suffix instead of overwriting them.

The packaged renderer loads locally through the secure `tinyasr://app` scheme, not localhost. The development workflow is unchanged. Packaged inference uses `resources/bin/tinyasr-cli.exe`; downloaded model data remains in `%APPDATA%\TinyASR Desktop\models` across application versions and is not included in the release or deleted when the release folder is removed. Only one packaged instance can run at a time. FFmpeg is deliberately not bundled; to transcribe MP3, video and incompatible WAV formats, install FFmpeg separately as described in Phase 4. Compatible WAV files and microphone transcription do not require FFmpeg.

On first launch, use Models to download the desired pack and shared VAD. Alternatively, to reuse development models without downloading them again, close the packaged app, then run the following from the project root (existing destination files are not overwritten):

```powershell
$destination = Join-Path $env:APPDATA 'TinyASR Desktop\models'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
Get-ChildItem .\models -Force -File | Where-Object {
    $_.Extension -in '.tzf', '.onnx' -or $_.Name -like '.*.verified.json'
} | ForEach-Object {
    if (-not (Test-Path -LiteralPath (Join-Path $destination $_.Name))) {
        Copy-Item -LiteralPath $_.FullName -Destination $destination
    }
}
```

For new packs, copy both the unpacked model and its `.verified.json` metadata to preserve offline integrity verification. The Models tab can repair anything that fails validation.

Manual verification of the **packaged** app:

1. Stop Vite and close any development Electron window. Launch the release EXE directly and confirm the UI renders.
2. Install or copy a speech pack and VAD. Restart and confirm the model remains installed.
3. Disconnect from the internet and transcribe a compatible WAV. Test MP3/video if FFmpeg is installed.
4. Test live microphone transcription, Stop and Clear, then export TXT and SRT from both modes.
5. Move or copy the entire release folder to a different location and launch again. Confirm the same installed models are available.
6. If possible, repeat on another Windows x64 machine without Node.js, Rust or the project source; install FFmpeg only if testing media conversion.

Run all backend tests with `npm test` and UI lint with `npm run lint` from `desktop/`. The release folder and native build outputs are ignored by Git; publish release artifacts separately after manual verification.

## Development workflow

Before starting a new phase, verify the current phase, review pending Git changes, commit the tested implementation, and push it to GitHub. Keep model weights, personal recordings, generated binaries, dependencies, and locally installed AI skill files out of commits.

## Credits

This project builds an application around the existing open-source TinyASR inference library by its upstream contributors, rather than implementing the speech recognition model itself. The original engine carries its own Apache-2.0 license. Model files are provided separately by the upstream model repository; consult its terms before redistributing them.
