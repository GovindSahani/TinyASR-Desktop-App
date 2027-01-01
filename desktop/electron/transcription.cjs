const { execFile } = require("node:child_process");
const { stat } = require("node:fs/promises");
const path = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const projectRoot = path.resolve(__dirname, "..", "..");
const executable = path.join(projectRoot, "cli", "target", "release", "tinyasr-cli.exe");
const modelDirectory = path.join(projectRoot, "models");
const languageModels = new Map([
    ["en", "en-ru-uk.tzf"],
    ["hi", "hi-mr-ur.tzf"],
    ["mr", "hi-mr-ur.tzf"]
]);

async function requireFile(filePath, message) {
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) {
        throw new Error(message);
    }
}

async function transcribeAudio(audioPath, language, signal) {
    const modelName = languageModels.get(language);
    if (!modelName) {
        throw new Error("Choose English, Hindi or Marathi.");
    }

    const modelPath = path.join(modelDirectory, modelName);
    const vadPath = path.join(modelDirectory, "silero_vad.onnx");

    await requireFile(executable, "The TinyASR CLI is missing. Build the release executable first.");
    await requireFile(modelPath, `Missing language model: ${modelName}.`);
    await requireFile(vadPath, "Missing voice detection model: silero_vad.onnx.");
    await requireFile(audioPath, "The selected audio file is no longer available. Choose it again.");

    const started = Date.now();

    try {
        // Pass arguments separately: no shell or command string is needed.
        const { stdout } = await execFileAsync(
            executable,
            [modelPath, vadPath, language, audioPath],
            {
                encoding: "utf8",
                windowsHide: true,
                maxBuffer: 16 * 1024 * 1024,
                signal
            }
        );

        return {
            text: stdout.trim(),
            elapsedSeconds: (Date.now() - started) / 1000
        };
    } catch (error) {
        const details = error.stderr?.trim().split(/\r?\n/).filter(Boolean);
        const reason = details?.at(-1) || error.message;
        throw new Error(`Transcription failed: ${reason}`);
    }
}

module.exports = { transcribeAudio };
