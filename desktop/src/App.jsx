import { useEffect, useRef, useState } from "react";
import { LiveController } from "./live-controller";
import ModelManager from "./ModelManager";
import "./App.css";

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
    const [mode, setMode] = useState("file");
    const [audio, setAudio] = useState(null);
    const [language, setLanguage] = useState("en");
    const [result, setResult] = useState(null);
    const [operation, setOperation] = useState(null);
    const [stage, setStage] = useState("preparing");
    const [error, setError] = useState("");
    const [liveError, setLiveError] = useState("");
    const [liveStatus, setLiveStatus] = useState("idle");
    const [liveTranscript, setLiveTranscript] = useState({ final: "", partial: "", words: [] });
    const [liveFinished, setLiveFinished] = useState(false);
    const [liveLevel, setLiveLevel] = useState(0);
    const [liveSeconds, setLiveSeconds] = useState(0);
    const [exportFeedback, setExportFeedback] = useState(null);
    const [inventory, setInventory] = useState(null);
    const [checkingModels, setCheckingModels] = useState(true);
    const [modelFeedback, setModelFeedback] = useState(null);
    const [modelProgress, setModelProgress] = useState(null);
    const [modelCancelling, setModelCancelling] = useState(false);
    const [modelSearch, setModelSearch] = useState("");
    const controller = useRef(null);
    const liveOutput = useRef(null);
    const followLiveOutput = useRef(true);
    const live = mode === "live";
    const managingModels = mode === "models";
    const languageModel = inventory?.models.find((model) => model.languages.includes(language));
    const vadModel = inventory?.models.find((model) => model.shared);
    const languageOptions = (inventory?.models || []).flatMap((model) =>
        model.languageOptions.map((option) => ({ ...option, installed: model.status === "installed" }))
    ).sort((a, b) => a.name.localeCompare(b.name, "en"));
    const installedLanguages = languageOptions.filter((option) => option.installed);
    const availableLanguages = languageOptions.filter((option) => !option.installed);
    const selectedLanguageName = languageOptions.find((option) => option.code === language)?.name || language;
    const modelReady = languageModel?.status === "installed" && vadModel?.status === "installed";
    const liveBusy = liveStatus !== "idle";
    const listening = liveStatus === "listening";
    const canClearLive = !liveBusy && !checkingModels && operation === null && Boolean(liveTranscript.final || liveTranscript.partial || liveSeconds || liveLevel || liveError || liveFinished);
    const busy = operation !== null || liveBusy || checkingModels;
    const canClearFile = !busy && Boolean(audio || result || error || exportFeedback);
    const transcribing = operation === "transcribing";
    const exportText = live ? liveTranscript.final : result?.text;
    const exportWords = live ? liveTranscript.words : result?.words;
    const canExport = !busy && Boolean(exportText?.trim()) && (!live || liveFinished);
    const currentStage = processingStages[stage] || processingStages.preparing;

    useEffect(() => {
        return window.tinyASR?.onTranscriptionStage?.(setStage);
    }, []);

    useEffect(() => () => { controller.current?.finish("", false); }, []);

    useEffect(() => {
        let current = true;
        const unsubscribe = window.tinyASR?.onModelProgress?.(setModelProgress);
        request((api) => api.listModels()).then((response) => {
            if (!current) return;
            if (response.ok) setInventory(response.data);
            else setModelFeedback({ error: true, message: response.error });
            setCheckingModels(false);
        });
        return () => { current = false; unsubscribe?.(); };
    }, []);

    useEffect(() => {
        if (followLiveOutput.current && liveOutput.current) {
            liveOutput.current.scrollTop = liveOutput.current.scrollHeight;
        }
    }, [liveTranscript, mode]);

    function resetLive() {
        setLiveError("");
        setLiveTranscript({ final: "", partial: "", words: [] });
        setExportFeedback(null);
        setLiveFinished(false);
        setLiveSeconds(0);
        followLiveOutput.current = true;
        setLiveLevel(0);
    }

    function startLive() {
        resetLive();
        setLiveStatus("loading");
        const session = new LiveController({
            onStatus: setLiveStatus,
            onUpdate: ({ type, text, words }) => setLiveTranscript((previous) => {
                if (type === "commit") return { final: previous.final + text, partial: "", words: [...previous.words, ...words] };
                if (type === "replace") return { final: text, partial: "", words };
                if (type === "partial") return { ...previous, partial: text };
                return previous;
            }),
            onLevel: (level, seconds) => {
                setLiveLevel(level);
                setLiveSeconds((previous) => previous + seconds);
            },
            onDone: (message, completed) => {
                setLiveError(message);
                setLiveFinished(completed);
                setLiveTranscript((previous) => ({ ...previous, partial: "" }));
                setLiveLevel(0);
                setLiveStatus("idle");
                controller.current = null;
            }
        });
        controller.current = session;
        session.start(language);
    }

    const liveStatusText = {
        idle: "Microphone off", loading: "Loading model…", microphone: "Opening microphone…",
        listening: "Listening", stopping: "Finishing transcript…", cancelling: "Cancelling…"
    }[liveStatus];
    const wholeSeconds = Math.floor(liveSeconds + 0.000001);
    const duration = `${String(Math.floor(wholeSeconds / 60)).padStart(2, "0")}:${String(wholeSeconds % 60).padStart(2, "0")}`;

    async function selectAudio() {
        setOperation("selecting");
        setError("");
        setExportFeedback(null);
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

    async function resetFile() {
        if (!canClearFile) return;
        setOperation("clearing");
        try {
            const response = await request((api) => api.clearAudio());
            if (!response.ok) {
                setError(response.error);
                return;
            }
            setAudio(null);
            setResult(null);
            setStage("preparing");
            setError("");
            setExportFeedback(null);
        } finally {
            setOperation(null);
        }
    }

    async function transcribe() {
        setOperation("transcribing");
        setStage("preparing");
        setResult(null);
        setError("");
        setExportFeedback(null);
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

    async function exportTranscript(format) {
        if (!canExport) return;
        setOperation(`exporting-${format}`);
        setExportFeedback(null);
        try {
            const response = await request((api) => api.exportTranscript({
                source: mode,
                format,
                text: exportText,
                words: format === "srt" ? exportWords : undefined
            }));
            if (!response.ok) setExportFeedback({ error: true, message: response.error });
            else if (response.data) setExportFeedback({ error: false, message: `Saved ${response.data.name}` });
        } finally {
            setOperation(null);
        }
    }

    async function refreshModels() {
        setOperation("model-refresh");
        setModelFeedback(null);
        try {
            const response = await request((api) => api.listModels());
            if (response.ok) setInventory(response.data);
            else {
                setInventory(null);
                setModelFeedback({ error: true, message: response.error });
            }
        } finally {
            setOperation(null);
        }
    }

    async function changeModel(id, action) {
        setOperation(action === "download" ? "model-download" : "model-remove");
        setModelCancelling(false);
        setModelProgress(null);
        setModelFeedback(null);
        try {
            const response = await request((api) => action === "download" ? api.downloadModel(id) : api.removeModel(id));
            if (response.ok) {
                setInventory(response.data);
                if (action === "download") setModelFeedback({ error: false, message: "Model installed successfully." });
            } else {
                const cancelled = response.error === "Download cancelled.";
                setModelFeedback({ error: !cancelled, message: response.error });
                const refreshed = await request((api) => api.listModels());
                setInventory(refreshed.ok ? refreshed.data : null);
            }
        } finally {
            setOperation(null);
            setModelProgress(null);
            setModelCancelling(false);
        }
    }

    async function cancelModelDownload() {
        setModelCancelling(true);
        const response = await request((api) => api.cancelModelDownload());
        if (!response.ok) {
            setModelFeedback({ error: true, message: response.error });
            setModelCancelling(false);
        }
    }

    function changeMode(nextMode) {
        if (nextMode !== mode) setExportFeedback(null);
        setMode(nextMode);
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
                    <div>
                        <h1>{managingModels ? "Models" : live ? "Live transcription" : "File transcription"}</h1>
                        <p>{managingModels ? "Download and manage the files used for on-device recognition." : live ? "Speak into your microphone and see your words appear as you talk." : "Turn audio and video recordings into text, entirely on your device."}</p>
                    </div>
                    <div className="mode-switch" role="group" aria-label="Workspace">
                        <button aria-pressed={mode === "file"} disabled={busy} onClick={() => changeMode("file")}>File</button>
                        <button aria-pressed={live} disabled={busy} onClick={() => changeMode("live")}>Microphone</button>
                        <button aria-pressed={managingModels} disabled={busy} onClick={() => { setModelSearch(""); changeMode("models"); }}>Models</button>
                    </div>
                </div>

                {managingModels ? (
                    <ModelManager
                        inventory={inventory} busy={busy} operation={operation}
                        progress={modelProgress} feedback={modelFeedback} cancelling={modelCancelling} onRefresh={refreshModels}
                        onDownload={(id) => changeModel(id, "download")} onRemove={(id) => changeModel(id, "remove")}
                        onCancel={cancelModelDownload} search={modelSearch} onSearch={setModelSearch}
                    />
                ) : <div className="transcription-layout">
                    <section className="input-panel" aria-labelledby="audio-heading">
                        <div className="input-header">
                            <h2 id="audio-heading">{live ? "Microphone" : "Media source"}</h2>
                            <button className="secondary-button clear-button" onClick={live ? resetLive : resetFile} disabled={live ? !canClearLive : !canClearFile}>Clear</button>
                        </div>
                        {live ? (
                            <>
                                <div className={`microphone-source ${listening ? "is-listening" : ""}`}>
                                    <div className="mic-status"><span className="mic-dot" />{liveStatusText}</div>
                                    <div className="mic-clock">{duration}</div>
                                    <div className="mic-meter" role="meter" aria-label="Microphone input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min(1, liveLevel * 4) * 100)}>
                                        {Array.from({ length: 24 }, (_, index) => <i key={index} className={liveLevel * 4 > index / 24 ? "lit" : ""} />)}
                                    </div>
                                    <span className="file-details">Default system microphone</span>
                                </div>
                                <p className="format-note">Audio is processed locally and isn't saved as a recording.</p>
                            </>
                        ) : (<>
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
                        </>)}

                        <label htmlFor="language">Spoken language</label>
                        <select id="language" value={language} disabled={busy} onChange={(event) => {
                            setLanguage(event.target.value);
                            setResult(null);
                            setError("");
                            setExportFeedback(null);
                        }}>
                            {!inventory && <option value={language}>{language === "en" ? "English" : language}</option>}
                            {installedLanguages.length > 0 && (
                                <optgroup label="Installed language packs">
                                    {installedLanguages.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
                                </optgroup>
                            )}
                            {availableLanguages.length > 0 && (
                                <optgroup label="Available to download">
                                    {availableLanguages.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
                                </optgroup>
                            )}
                        </select>

                        {live ? (
                            liveStatus === "idle" ? <button className="primary-button" onClick={startLive} disabled={busy || !modelReady}>Start listening</button> :
                            listening ? <button className="primary-button stop-button" onClick={() => controller.current?.stop()}>Stop listening</button> :
                            liveStatus === "stopping" || liveStatus === "cancelling" ? <button className="primary-button" disabled>{liveStatus === "stopping" ? "Finalizing…" : "Cancelling…"}</button> :
                            <button className="primary-button" onClick={() => { setLiveStatus("cancelling"); controller.current?.finish(); }}>Cancel startup</button>
                        ) : <button className="primary-button" onClick={transcribe} disabled={!audio || busy || !modelReady}>
                            {transcribing ? currentStage.button : "Transcribe file"}
                        </button>}
                        {!modelReady && !liveBusy && (
                            <div className="model-required">
                                <p>{!inventory ? "Check your installed models before transcribing." : languageModel?.status !== "installed" ? `${selectedLanguageName} model needs to be installed.` : "The shared voice detection model needs to be installed."}</p>
                                <button className="model-link" disabled={busy} onClick={() => {
                                    setModelSearch(!inventory ? "" : languageModel?.status !== "installed" ? selectedLanguageName : "voice activity detection");
                                    changeMode("models");
                                }}>Manage models</button>
                            </div>
                        )}
                        {(live ? liveError : error) && (
                            <div className="error-message" role="alert">
                                <span className="error-icon" aria-hidden="true">!</span>
                                <p>{live ? liveError : error}</p>
                            </div>
                        )}
                    </section>

                    <section className="output-panel" aria-labelledby="transcript-heading" aria-busy={transcribing}>
                        <div className="output-header">
                            <h2 id="transcript-heading">Transcript</h2>
                            {live ? liveBusy && <span className="timing">{liveStatusText}</span> : result && <span className="timing">{result.elapsedSeconds.toFixed(2)} s processing</span>}
                        </div>

                        {live ? (
                            liveTranscript.final || liveTranscript.partial ? (
                                <div className="transcript-text live-transcript" ref={liveOutput} onScroll={(event) => {
                                    const element = event.currentTarget;
                                    followLiveOutput.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
                                }}>
                                    <span aria-live="polite">{liveTranscript.final}</span><span className="partial-text">{liveTranscript.partial}</span>
                                </div>
                            ) : (
                                <div className="empty-transcript" role="status">
                                    <div className={`signal ${liveBusy ? "signal-active" : ""}`} aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /><i /></div>
                                    <h3>{liveFinished ? "No speech recognized" : liveBusy ? liveStatusText : "Ready when you are"}</h3>
                                    <p>{liveFinished ? "Check your microphone and spoken language, then try again." : listening ? "Speak naturally. Unfinished words may change as TinyASR hears more context." : liveBusy ? "Please keep this window open." : "Select a language and start listening."}</p>
                                </div>
                            )
                        ) : result ? (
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
                        <div className="export-footer">
                            {exportFeedback && (
                                <p className={`export-feedback ${exportFeedback.error ? "export-error" : "export-success"}`} role={exportFeedback.error ? "alert" : "status"}>
                                    {exportFeedback.message}
                                </p>
                            )}
                            <div className="export-actions" role="group" aria-label="Export transcript">
                                <button className="secondary-button" disabled={!canExport} onClick={() => exportTranscript("txt")}>
                                    {operation === "exporting-txt" ? "Saving..." : "Export TXT"}
                                </button>
                                <button className="secondary-button" disabled={!canExport || !exportWords?.length} onClick={() => exportTranscript("srt")}>
                                    {operation === "exporting-srt" ? "Saving..." : "Export SRT"}
                                </button>
                            </div>
                        </div>
                    </section>
                </div>}
            </div>
        </main>
    );
}

export default App;
