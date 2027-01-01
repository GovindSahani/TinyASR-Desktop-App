import { useEffect, useState } from "react";
import "./App.css";

const languages = [
    { code: "en", name: "English" },
    { code: "hi", name: "Hindi" },
    { code: "mr", name: "Marathi" }
];

const processingStages = {
    preparing: { title: "Preparing your file", button: "Preparing…", detail: "Checking the selected recording." },
    converting: { title: "Preparing audio", button: "Converting audio…", detail: "Extracting and converting the audio locally for TinyASR." },
    transcribing: { title: "Transcribing your recording", button: "Transcribing…", detail: "The local model is recognizing speech. Keep this window open." }
};

function formatSize(bytes) {
    return bytes >= 1024 * 1024
        ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.ceil(bytes / 1024)} KB`;
}

async function request(action) {
    if (!window.tinyASR) {
        return { ok: false, error: "Open TinyASR in its Electron desktop window, not a web browser." };
    }

    try {
        const response = await action(window.tinyASR);
        if (typeof response?.ok !== "boolean") throw new Error("Invalid desktop response.");
        return response;
    } catch (error) {
        console.error("TinyASR desktop communication failed:", error);
        return { ok: false, error: "Could not communicate with TinyASR. Restart the desktop application and try again." };
    }
}

function App() {
    const [audio, setAudio] = useState(null);
    const [language, setLanguage] = useState("en");
    const [result, setResult] = useState(null);
    const [operation, setOperation] = useState(null);
    const [stage, setStage] = useState("preparing");
    const [error, setError] = useState("");
    const busy = operation !== null;
    const transcribing = operation === "transcribing";
    const currentStage = processingStages[stage] || processingStages.preparing;

    useEffect(() => {
        return window.tinyASR?.onTranscriptionStage?.(setStage);
    }, []);

    async function selectAudio() {
        setOperation("selecting");
        setError("");
        try {
            const response = await request((api) => api.selectAudio());
            if (!response.ok) {
                setError(response.error);
            } else if (response.data) {
                setAudio(response.data);
                setResult(null);
            }
        } finally {
            setOperation(null);
        }
    }

    async function transcribe() {
        setOperation("transcribing");
        setStage("preparing");
        setResult(null);
        setError("");
        try {
            const response = await request((api) => api.transcribe(language));
            if (response.ok) {
                setResult(response.data);
            } else {
                setError(response.error);
            }
        } finally {
            setOperation(null);
        }
    }

    return (
        <main className="app-shell">
            <header className="app-header">
                <div className="brand">
                    <span className="brand-mark" aria-hidden="true">
                        <i /><i /><i /><i /><i />
                    </span>
                    TinyASR
                </div>
                <span className="privacy-status"><span /> On-device processing</span>
            </header>

            <div className="workspace">
                <div className="workspace-heading">
                    <h1>File transcription</h1>
                    <p>Turn audio and video recordings into text, entirely on your device.</p>
                </div>

                <div className="transcription-layout">
                    <section className="input-panel" aria-labelledby="audio-heading">
                        <h2 id="audio-heading">Media source</h2>
                        <div className="file-picker">
                            <div className="file-icon" aria-hidden="true">{audio?.extension?.toUpperCase() || "FILE"}</div>
                            <strong className="file-name" title={audio?.name}>
                                {audio ? audio.name : "Choose a recording"}
                            </strong>
                            <span className="file-details">
                                {audio ? formatSize(audio.size) : "Audio or video file"}
                            </span>
                            <button className="secondary-button" onClick={selectAudio} disabled={busy}>
                                {operation === "selecting" ? "Opening…" : audio ? "Change file" : "Browse files"}
                            </button>
                        </div>
                        <p className="format-note">WAV, MP3, M4A, FLAC, MP4, MKV and more. Audio is converted automatically when needed.</p>

                        <label htmlFor="language">Spoken language</label>
                        <select id="language" value={language} disabled={busy} onChange={(event) => {
                            setLanguage(event.target.value);
                            setResult(null);
                            setError("");
                        }}>
                            {languages.map((item) => (
                                <option key={item.code} value={item.code}>{item.name}</option>
                            ))}
                        </select>

                        <button className="primary-button" onClick={transcribe} disabled={!audio || busy}>
                            {transcribing ? currentStage.button : "Transcribe file"}
                        </button>
                        {error && (
                            <div className="error-message" role="alert">
                                <span className="error-icon" aria-hidden="true">!</span>
                                <p>{error}</p>
                            </div>
                        )}
                    </section>

                    <section className="output-panel" aria-labelledby="transcript-heading" aria-busy={transcribing}>
                        <div className="output-header">
                            <h2 id="transcript-heading">Transcript</h2>
                            {result && <span className="timing">{result.elapsedSeconds.toFixed(2)} s processing</span>}
                        </div>

                        {result ? (
                            result.text ? (
                                <div className="transcript-text" aria-live="polite">{result.text}</div>
                            ) : (
                                <div className="empty-transcript" role="status">
                                    <h3>No speech recognized</h3>
                                    <p>Try a recording with clearer speech or check the spoken language.</p>
                                </div>
                            )
                        ) : (
                            <div className="empty-transcript" role="status">
                                <div className={`signal ${transcribing ? "signal-active" : ""}`} aria-hidden="true">
                                    <i /><i /><i /><i /><i /><i /><i /><i /><i />
                                </div>
                                <h3>{transcribing ? currentStage.title : "Your words will appear here"}</h3>
                                <p>{transcribing
                                    ? currentStage.detail
                                    : "Choose an audio or video file to start transcription."}</p>
                            </div>
                        )}
                    </section>
                </div>
            </div>
        </main>
    );
}

export default App;
