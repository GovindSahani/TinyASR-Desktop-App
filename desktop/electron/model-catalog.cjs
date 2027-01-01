const manifest = require("./model-catalog.json");

const knownDecoded = {
    "en-ru-uk.tzf": { bytes: 38257705, sha256: "78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69" },
    "hi-mr-ur.tzf": { bytes: 42916681, sha256: "8b936c34c4aa1857425c016e5e304db87419129d3509835fd539ade5ddd4a133" },
    "silero_vad.onnx": { bytes: 2204103, sha256: "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31" }
};

const names = new Intl.DisplayNames(["en"], { type: "language", languageDisplay: "standard" });
const variantNames = {
    "no-Bokmål": "Norwegian (Bokmål)", "no-Nynorsk": "Norwegian (Nynorsk)",
    "sr-Latn": "Serbian (Latin)", "sr": "Serbian (Cyrillic)",
    "hi-Deva": "Hindi (Devanagari)", "mr-Deva": "Marathi (Devanagari)",
    "zh-Hans": "Chinese (Simplified)", "zh-Hant": "Chinese (Traditional)",
    "ja-Hira": "Japanese (Hiragana)", "ja-Kana": "Japanese (Katakana)",
    "yue": "Cantonese",
    "ar-EG": "Arabic (Egyptian)", "ar-Levantine": "Arabic (Levantine)",
    "ar-Gulf": "Arabic (Gulf)", "ar-IQ": "Arabic (Iraqi)", "ar-MA": "Arabic (Moroccan)",
    "ar-DZ": "Arabic (Algerian)", "ar-TN": "Arabic (Tunisian)", "ar-LY": "Arabic (Libyan)",
    "ar-SD": "Arabic (Sudanese)", "ar-YE": "Arabic (Yemeni)", "ar-MR": "Arabic (Mauritanian)",
    "ku-Kurmanji": "Kurdish (Kurmanji)", "ku-Sorani": "Kurdish (Sorani)",
    "uz-Latn": "Uzbek (Latin)", "uz-Latin-Russian": "Uzbek (Latin with Russian)",
    "uz-Cyrl": "Uzbek (Cyrillic)"
};

function languageName(code) {
    if (variantNames[code]) return variantNames[code];
    try { return names.of(code) || code; }
    catch { return code; }
}

function createCatalog(data) {
    const catalog = [];
    const codes = new Set();
    const files = new Set();
    for (const item of data.models) {
        // Only speech packs and the VAD required by this CLI are installable.
        const shared = item.file === "silero_vad.onnx";
        if (!shared && !/^[a-z0-9-]+\.tzf$/.test(item.file)) continue;
        if (item.version > data.engineVersion) continue;
        if (files.has(item.file) || !/^[a-f0-9]{64}$/.test(item.archiveSha256) ||
            !Number.isSafeInteger(item.archiveBytes) || item.archiveBytes <= 0) {
            throw new Error("Invalid pinned TinyASR model catalog.");
        }
        files.add(item.file);
        const id = shared ? "vad" : item.file === "en-ru-uk.tzf" ? "english"
            : item.file === "hi-mr-ur.tzf" ? "indic" : item.file.slice(0, -4);
        const languages = shared ? [] : item.languages;
        for (const code of languages) {
            if (codes.has(code)) throw new Error(`Duplicate model language: ${code}`);
            codes.add(code);
        }
        const languageOptions = languages.map((code) => ({ code, name: languageName(code) }));
        const bases = [...new Set(languages.map((code) => code.split("-")[0]))];
        const baseNames = bases.map((code) => code === "sr" ? "Serbian" : languageName(code));
        catalog.push(Object.freeze({ ...item, ...knownDecoded[item.file], id, shared, languages,
            languageOptions, baseNames,
            name: shared ? "Voice activity detection" : baseNames.join(", ") }));
    }
    return Object.freeze(catalog);
}

const catalog = createCatalog(manifest);
const revision = manifest.revision;
const engineVersion = manifest.engineVersion;
const baseUrl = `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${revision}/models/`;

module.exports = { catalog, revision, engineVersion, baseUrl, createCatalog, languageName };
