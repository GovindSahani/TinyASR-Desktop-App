import { useState } from "react";
import "./App.css";

const languages = [
    { code: "en", name: "English" },
    { code: "hi", name: "Hindi" },
    { code: "mr", name: "Marathi" }
];

function formatSize(bytes) {
    return bytes >= 1024 * 1024
        ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
        : `${Math.ceil(bytes / 1024)} KB`;
}

function App() {
    const [audio, setAudio] = useState(null);
    const [language, setLanguage] = useState("en");
    const [result, setResult] = useState(null);
    const [operation, setOperation] = useState(null);
    const [error, setError] = useState("");
    const busy = operation !== null;
    const transcribing = operation === "transcribing";

    function getAPI() {
        if (!window.tinyASR) {
            throw new Error("Open TinyASR in its Electron desktop window, not a web browser.");
        }
        return window.tinyASR;
    }

    async function selectAudio() {
        setOperation("selecting");
        setError("");
        try {
            const file = await getAPI().selectAudio();
            if (file) {
                setAudio(file);
                setResult(null);
            }
        } catch (err) {
            setError(err.message);
        } finally {
            setOperation(null);
        }
    }

    async function transcribe() {
        setOperation("transcribing");
        setResult(null);
        setError("");
        try {
            const transcription = await getAPI().transcribe(language);
            setResult(transcription);
        } catch (err) {
            setError(err.message);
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
                    <p>Turn a recording into text, without sending your audio online.</p>
                </div>

                <div className="transcription-layout">
                    <section className="input-panel" aria-labelledby="audio-heading">
                        <h2 id="audio-heading">Audio source</h2>
                        <div className="file-picker">
                            <div className="file-icon" aria-hidden="true">WAV</div>
                            <strong className="file-name" title={audio?.name}>
                                {audio ? audio.name : "Choose a recording"}
                            </strong>
                            <span className="file-details">
                                {audio ? formatSize(audio.size) : "WAV audio file"}
                            </span>
                            <button className="secondary-button" onClick={selectAudio} disabled={busy}>
                                {operation === "selecting" ? "Opening…" : audio ? "Change file" : "Browse files"}
                            </button>
                        </div>
                        <p className="format-note">Required format: 16-bit PCM, mono, 16 kHz WAV.</p>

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
                            {transcribing ? "Transcribing…" : "Transcribe audio"}
                        </button>
                        {error && <p className="error-message" role="alert">{error}</p>}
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
                                <h3>{transcribing ? "Processing your recording" : "Your words will appear here"}</h3>
                                <p>{transcribing
                                    ? "The local model is processing the audio. Keep this window open."
                                    : "Select a WAV file and start transcription."}</p>
                            </div>
                        )}
                    </section>
                </div>
            </div>
        </main>
    );
}

export default App;
