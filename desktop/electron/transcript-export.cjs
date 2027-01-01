const { UserError } = require("./errors.cjs");
const { isTimedWord, formatWords } = require("./timed-words.cjs");

function srtTimestamp(milliseconds) {
    const hours = Math.floor(milliseconds / 3_600_000);
    const minutes = Math.floor(milliseconds / 60_000) % 60;
    const seconds = Math.floor(milliseconds / 1000) % 60;
    const ms = milliseconds % 1000;
    return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":") +
        "," + String(ms).padStart(3, "0");
}

function wrapCaption(text) {
    const lines = [];
    let line = "";
    for (const word of text.split(/\s+/u)) {
        if (line && line.length + word.length + 1 > 42) {
            lines.push(line);
            line = "";
        }
        line += (line ? " " : "") + word;
    }
    if (line) lines.push(line);
    return lines.join("\r\n");
}

function formatSrt(words) {
    if (!Array.isArray(words) || !words.length || !words.every(isTimedWord)) {
        throw new UserError("Word timings are unavailable. Transcribe the recording again before exporting SRT.");
    }

    const cues = [];
    let cue = null;
    let lastStart = -1;
    let paragraphBreak = false;
    for (const word of words) {
        const start = Math.round(word.start * 1000);
        const end = Math.round(word.end * 1000);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < lastStart) {
            throw new UserError("The transcript contains invalid subtitle timings. Transcribe the recording again.");
        }
        lastStart = start;
        if (!word.text.trim()) {
            paragraphBreak = true;
            continue;
        }
        if (end <= start) {
            throw new UserError("The transcript contains invalid subtitle timings. Transcribe the recording again.");
        }
        const nextText = cue ? cue.text + (word.join && !paragraphBreak ? "" : " ") + word.text : word.text;
        // Divide at pauses, sentence boundaries, or a readable length/duration.
        // Do not split joined tokens or create overlapping subtitle cues.
        const split = cue && (!word.join || paragraphBreak) && start >= cue.end &&
            (paragraphBreak || start - cue.end >= 800 || end - cue.start > 6000 ||
                nextText.length > 84 || /[.!?।॥]["'”’]*$/u.test(cue.text));
        if (!cue || split) {
            if (cue) cues.push(cue);
            cue = { start, end, text: word.text };
        } else {
            cue.end = Math.max(cue.end, end);
            cue.text = nextText;
        }
        paragraphBreak = false;
    }
    if (cue) cues.push(cue);

    const captions = cues.filter((item) => item.text.trim()).map((item, index) =>
        `${index + 1}\r\n${srtTimestamp(item.start)} --> ${srtTimestamp(item.end)}\r\n${wrapCaption(item.text.trim())}`
    );
    if (!captions.length) throw new UserError("There is no transcript to export.");
    return captions.join("\r\n\r\n") + "\r\n\r\n";
}

function createExportContent({ format, text, words } = {}) {
    if (typeof text !== "string" || !text.trim()) {
        throw new UserError("There is no transcript to export.");
    }
    if (format === "txt") {
        return text.trim().replace(/\r?\n/g, "\r\n") + "\r\n";
    }
    if (format === "srt") {
        const content = formatSrt(words);
        if (formatWords(words).trim() !== text.trim()) {
            throw new UserError("The subtitle timings do not match the transcript. Transcribe it again.");
        }
        return content;
    }
    throw new UserError("Choose TXT or SRT to export the transcript.");
}

module.exports = { createExportContent, formatSrt, srtTimestamp };
