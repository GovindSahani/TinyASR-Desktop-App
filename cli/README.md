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
tinyasr-cli <model.tzf> <silero_vad.onnx> <language> <audio.wav> [threads]
```

Select `en-ru-uk.tzf` for English (`en`), or `hi-mr-ur.tzf` for Hindi (`hi`), Marathi (`mr`) and their supported script variants. The language code is passed explicitly; there is no automatic language detection in this version.

Input must be 16-bit PCM mono WAV at 16,000 Hz. Convert other audio formats before passing them to the CLI. An optional positive thread count defaults to at most four logical CPUs. Plain transcript text goes to stdout; status and errors go to stderr. This enables a future Electron main process to spawn the executable and capture its output without mixing diagnostics with the transcript.

