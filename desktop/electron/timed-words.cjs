const { UserError } = require("./errors.cjs");

function isTimedWord(word) {
    return word && typeof word.text === "string" &&
        typeof word.join === "boolean" && Number.isFinite(word.start) &&
        Number.isFinite(word.end) && word.start >= 0 &&
        (word.end > word.start || (word.end === word.start && !word.text.trim()));
}

// Newline-only tokens can be inserted by TinyASR's paragraph formatter.
// Escape them in the line protocol so the transcript retains its formatting.
function decodeText(text) {
    return text.replace(/\\([\s\S]|$)/gu, (_match, char) => {
        const decoded = ({ "\\": "\\", r: "\r", n: "\n", t: "\t" })[char];
        if (decoded === undefined) throw new Error("Invalid word text escape.");
        return decoded;
    });
}

function parseWordEvent(line) {
    const [type, ...fields] = line.split("\t");
    if (!["commit", "partial", "replace"].includes(type) || fields.length % 4 !== 0) {
        throw new Error("Invalid timed word event.");
    }
    const words = [];
    for (let index = 0; index < fields.length; index += 4) {
        const [start, end, join, text] = fields.slice(index, index + 4);
        const word = { start: Number(start), end: Number(end), join: join === "1", text: decodeText(text) };
        if (!start.trim() || !end.trim() || !["0", "1"].includes(join) || !isTimedWord(word)) {
            throw new Error("Invalid word timing.");
        }
        words.push(word);
    }
    return { type, words };
}

function formatWords(words, hasPrevious = false) {
    let text = "";
    for (const word of words) {
        if (hasPrevious && !word.join) text += " ";
        text += word.text;
        hasPrevious = true;
    }
    return text;
}

function parseFileTranscript(stdout) {
    const lines = stdout.split(/\r?\n/);
    if (lines.shift() !== "words-v1") {
        throw new UserError("Rebuild the TinyASR CLI to enable transcript exports.");
    }
    const words = [];
    for (const line of lines) {
        if (!line) continue;
        const event = parseWordEvent(line);
        if (event.type !== "commit") throw new Error("Unexpected file transcription event.");
        words.push(...event.words);
    }
    return { text: formatWords(words).trim(), words };
}

module.exports = { isTimedWord, parseWordEvent, parseFileTranscript, formatWords };
