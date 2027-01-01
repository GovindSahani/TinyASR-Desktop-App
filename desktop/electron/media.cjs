const { mkdtemp, open, rm, rmdir } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { runLocalProcess } = require("./local-process.cjs");
const { UserError } = require("./errors.cjs");

const audioExtensions = ["wav", "mp3", "m4a", "aac", "flac", "ogg", "opus", "wma", "aiff", "aif"];
const videoExtensions = ["mp4", "mkv", "mov", "webm", "avi", "m4v", "mpeg", "mpg", "3gp"];
const supportedExtensions = [...audioExtensions, ...videoExtensions];

// Match the CLI's WAV requirements. Read only headers, not the whole recording.
async function isCompatibleWav(filePath) {
    if (path.extname(filePath).toLowerCase() !== ".wav") return false;

    const file = await open(filePath, "r");
    try {
        const { size } = await file.stat();
        const header = Buffer.alloc(12);
        if ((await file.read(header, 0, 12, 0)).bytesRead !== 12 ||
            header.toString("ascii", 0, 4) !== "RIFF" ||
            header.toString("ascii", 8, 12) !== "WAVE") return false;

        const riffEnd = header.readUInt32LE(4) + 8;
        if (riffEnd < 12 || riffEnd > size) return false;

        let formatFound = false;
        let dataFound = false;
        const chunk = Buffer.alloc(8);
        const format = Buffer.alloc(16);

        for (let offset = 12; offset + 8 <= riffEnd;) {
            if ((await file.read(chunk, 0, 8, offset)).bytesRead !== 8) return false;
            const name = chunk.toString("ascii", 0, 4);
            const length = chunk.readUInt32LE(4);
            const start = offset + 8;
            const end = start + length + (length % 2);
            if (end > riffEnd) return false;

            if (name === "fmt " && !formatFound) {
                if (length < 16 || (await file.read(format, 0, 16, start)).bytesRead !== 16) return false;
                if (format.readUInt16LE(0) !== 1 ||
                    format.readUInt16LE(2) !== 1 ||
                    format.readUInt32LE(4) !== 16000 ||
                    format.readUInt16LE(12) !== 2 ||
                    format.readUInt16LE(14) !== 16) return false;
                formatFound = true;
            } else if (name === "data" && !dataFound) {
                if (length === 0 || length % 2 !== 0) return false;
                dataFound = true;
            }

            if (formatFound && dataFound) return true;
            offset = end;
        }
        return false;
    } finally {
        await file.close();
    }
}

async function convertToWav(inputPath, outputPath, signal) {
    const ffmpeg = process.env.TINYASR_FFMPEG_PATH || "ffmpeg";

    try {
        await runLocalProcess(ffmpeg, [
            "-nostdin", "-hide_banner", "-loglevel", "error", "-n",
            "-protocol_whitelist", "file,pipe",
            "-i", inputPath,
            "-map", "0:a:0", "-vn", "-sn", "-dn",
            "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
            "-f", "wav", outputPath
        ], { windowsHide: true, encoding: "utf8", maxBuffer: 1024 * 1024, signal });
    } catch (error) {
        if (signal?.aborted) throw new UserError("Transcription cancelled.");
        if (error.code === "ENOENT") {
            throw new UserError("FFmpeg is required for this file. Install FFmpeg, add it to PATH, then restart TinyASR.", { cause: error });
        }
        const details = error.stderr?.trim().split(/\r?\n/).filter(Boolean) || [];
        if (details.some((line) => /matches no streams|stream map.*no streams|does not contain any stream/i.test(line))) {
            const source = videoExtensions.includes(path.extname(inputPath).slice(1).toLowerCase()) ? "video" : "file";
            throw new UserError(`This ${source} has no audio track to transcribe. Please select a file containing audio.`);
        }
        throw new UserError("Could not convert this file. Check that it plays correctly and that you have enough free disk space, or try another file.", { cause: error });
    }

    if (!await isCompatibleWav(outputPath)) {
        throw new UserError("No usable audio was found in this file. Please select a different recording.");
    }
}

// Keep the source untouched and remove only the temporary files we create.
async function withPreparedAudio(inputPath, signal, onStage, runInference) {
    signal?.throwIfAborted();
    if (await isCompatibleWav(inputPath)) {
        signal?.throwIfAborted();
        onStage("transcribing");
        return runInference(inputPath);
    }

    signal?.throwIfAborted();
    onStage("converting");
    const directory = await mkdtemp(path.join(os.tmpdir(), "tinyasr-"));
    const outputPath = path.join(directory, "audio.wav");
    try {
        await convertToWav(inputPath, outputPath, signal);
        signal?.throwIfAborted();
        onStage("transcribing");
        return await runInference(outputPath);
    } finally {
        try {
            await rm(outputPath, { force: true });
            await rmdir(directory);
        } catch (error) {
            console.warn("Could not remove temporary conversion files:", error.message);
        }
    }
}

module.exports = { audioExtensions, videoExtensions, supportedExtensions, withPreparedAudio };
