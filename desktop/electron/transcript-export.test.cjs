const test = require("node:test");
const assert = require("node:assert/strict");
const { parseWordEvent, parseFileTranscript, formatWords } = require("./timed-words.cjs");
const { createExportContent, formatSrt, srtTimestamp } = require("./transcript-export.cjs");

const word = (text, start, end, join = false) => ({ text, start, end, join });

test("parse timed protocol without losing Unicode or joining", () => {
    const result = parseFileTranscript(
        "words-v1\r\ncommit\t0.4\t0.8\t0\tनमस्ते\r\ncommit\t0.8\t0.92\t1\t!\t1.2\t1.6\t0\tHello.\r\n"
    );
    assert.equal(result.text, "नमस्ते! Hello.");
    assert.deepEqual(result.words[0], word("नमस्ते", 0.4, 0.8));
    assert.equal(formatWords(result.words.slice(1), true), "! Hello.");
    assert.deepEqual(parseWordEvent("partial"), { type: "partial", words: [] });
    assert.deepEqual(parseWordEvent("replace\t0\t0.4\t0\tनमस्कार").words, [word("नमस्कार", 0, 0.4)]);
    assert.throws(() => parseFileTranscript("legacy plain transcript"), /Rebuild/);
    assert.throws(() => parseWordEvent("commit\t0\tNaN\t0\tHi"), /timing/);
});

test("TXT contains the complete transcript and preserves multilingual text", () => {
    assert.equal(createExportContent({ format: "txt", text: "Hello.\nनमस्कार." }), "Hello.\r\nनमस्कार.\r\n");
    assert.throws(() => createExportContent({ format: "txt", text: " " }), /no transcript/i);
});

test("paragraph break tokens preserve TXT formatting without creating zero-duration subtitles", () => {
    const { text, words } = parseFileTranscript(
        "words-v1\ncommit\t0\t0.7\t0\tHello.\ncommit\t1.2\t1.2\t1\t\\n\\n\t1.2\t2.0\t1\tNext.\n"
    );
    assert.equal(text, "Hello.\n\nNext.");
    assert.equal(createExportContent({ format: "txt", text, words }), "Hello.\r\n\r\nNext.\r\n");
    assert.equal(createExportContent({ format: "srt", text, words }),
        "1\r\n00:00:00,000 --> 00:00:00,700\r\nHello.\r\n\r\n2\r\n00:00:01,200 --> 00:00:02,000\r\nNext.\r\n\r\n");
    assert.equal(parseWordEvent("commit\t0\t1\t0\tC:\\\\folder\\\\").words[0].text, "C:\\folder\\");
    assert.throws(() => parseWordEvent("commit\t0\t1\t0\t\\x"), /escape/);
});

test("SRT uses recognized speech times, preserves pauses and word joins", () => {
    const words = [
        word("Hello", 0.4, 0.8), word(".", 0.8, 0.92, true),
        word("नमस्कार", 2.12, 2.8), word("मित्रांनो!", 2.8, 3.55)
    ];
    assert.equal(createExportContent({ format: "srt", text: formatWords(words), words }),
        "1\r\n00:00:00,400 --> 00:00:00,920\r\nHello.\r\n\r\n2\r\n00:00:02,120 --> 00:00:03,550\r\nनमस्कार मित्रांनो!\r\n\r\n");
    assert.equal(srtTimestamp(3_661_234), "01:01:01,234");
});

test("long continuous speech splits into readable, numbered captions", () => {
    const words = Array.from({ length: 30 }, (_, index) => word("example", index * 0.6, index * 0.6 + 0.6));
    const cues = formatSrt(words).trim().split("\r\n\r\n");
    assert.ok(cues.length > 1);
    assert.ok(cues.every((cue, index) => cue.startsWith(`${index + 1}\r\n`)));
    assert.ok(cues.every((cue) => cue.split("\r\n").slice(2).every((line) => line.length <= 42)));
    assert.equal(cues.map((cue) => cue.split("\r\n").slice(2).join(" ")).join(" "), formatWords(words));
});

test("missing, invalid and mismatched timestamps are not silently invented", () => {
    assert.throws(() => createExportContent({ format: "srt", text: "Hello", words: [] }), /timings/);
    assert.throws(() => formatSrt([word("Hello", 1, 0)]), /timings/);
    assert.throws(() => createExportContent({ format: "srt", text: "other", words: [word("Hello", 0, 1)] }), /match/);
});
