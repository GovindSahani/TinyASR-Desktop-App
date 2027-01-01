const { stat } = require("node:fs/promises");
const { withPreparedAudio } = require("./media.cjs");
const { runLocalProcess } = require("./local-process.cjs");
const { UserError } = require("./errors.cjs");
const { parseFileTranscript } = require("./timed-words.cjs");
const { modelById, modelForLanguage, requireModel } = require("./models.cjs");

const { runtimePaths, engineRepairMessage } = require("./runtime-paths.cjs");
const { executable } = runtimePaths();

async function requireFile(filePath, message) {
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) {
        throw new UserError(message);
    }
}

async function getInferenceConfig(language) {
    const model = modelForLanguage(language);
    await requireFile(executable, `The TinyASR engine executable is missing. ${engineRepairMessage()}`);
    const modelPath = await requireModel(model);
    const vadPath = await requireModel(modelById("vad"));
    return { executable, modelPath, vadPath, language };
}

async function transcribeAudio(audioPath, language, signal, onStage = () => {}) {
    const { modelPath, vadPath } = await getInferenceConfig(language);
    await requireFile(audioPath, "The selected media file is no longer available. Choose it again.");

    const started = Date.now();
    const transcript = await withPreparedAudio(audioPath, signal, onStage, (wavPath) =>
        runInference(wavPath, modelPath, vadPath, language, signal)
    );
    return { ...transcript, elapsedSeconds: (Date.now() - started) / 1000 };
}

async function runInference(audioPath, modelPath, vadPath, language, signal) {
    try {
        // Pass arguments separately: no shell or command string is needed.
        const { stdout } = await runLocalProcess(
            executable,
            [modelPath, vadPath, language, audioPath, "--timed"],
            {
                encoding: "utf8",
                windowsHide: true,
                maxBuffer: 16 * 1024 * 1024,
                signal
            }
        );

        return parseFileTranscript(stdout);
    } catch (error) {
        if (signal?.aborted) throw new UserError("Transcription cancelled.");
        if (error instanceof UserError) throw error;
        if (error.stderr?.includes("Usage: tinyasr-cli")) {
            throw new UserError(`The TinyASR engine is incompatible. ${engineRepairMessage()}`);
        }
        throw new UserError("TinyASR could not transcribe this recording. Try another file or restart the application.", { cause: error });
    }
}

module.exports = { transcribeAudio, getInferenceConfig };
