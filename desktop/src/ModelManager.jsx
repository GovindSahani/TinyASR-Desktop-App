import { useState } from "react";

const sizeText = (bytes) => `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
const normalize = (text) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("en");

export default function ModelManager({ inventory, busy, operation, progress, feedback, cancelling, onRefresh, onDownload, onRemove, onCancel, search, onSearch }) {
    const [filter, setFilter] = useState("all");
    const downloading = operation === "model-download";
    const models = inventory?.models || [];
    const speechPacks = models.filter((model) => !model.shared);
    const installed = speechPacks.filter((model) => model.status === "installed");
    const activeModel = models.find((model) => model.id === progress?.id);
    const percentage = progress?.phase === "verifying" ? 100
        : Math.min(99, Math.floor((progress?.received || 0) / (progress?.total || 1) * 100));
    const terms = normalize(search.trim()).split(/\s+/).filter(Boolean);
    const visible = models.filter((model) => {
        if (filter === "installed" && model.status !== "installed") return false;
        if (filter === "available" && model.status === "installed") return false;
        const haystack = normalize([model.id, model.name, model.file,
            ...model.languages, ...model.languageOptions.map((option) => option.name)].join(" "));
        return terms.every((term) => haystack.includes(term));
    }).sort((a, b) => Number(b.shared) - Number(a.shared) ||
        Number(b.status === "installed") - Number(a.status === "installed") ||
        a.name.localeCompare(b.name, "en"));
    const baseLanguageCount = new Set(speechPacks.flatMap((model) => model.baseNames)).size;

    return (
        <section className="models-panel" aria-label="Local models">
            <div className="models-summary">
                <div>
                    <h2>Model library</h2>
                    <p>{inventory ? `${installed.length} of ${speechPacks.length} speech packs installed · ${baseLanguageCount} languages` : "Check installed files before managing your models."}</p>
                </div>
                <div className="models-summary-actions">
                    {inventory && <div className="storage-metric"><strong>{sizeText(inventory.installedBytes)}</strong><span>Model storage</span></div>}
                    <button className="secondary-button" disabled={busy} onClick={onRefresh}>{operation === "model-refresh" ? "Checking..." : "Refresh"}</button>
                </div>
            </div>

            {inventory && (
                <div className="model-toolbar">
                    <div className="model-search-field">
                        <span className="search-mark" aria-hidden="true" />
                        <input type="search" aria-label="Search models by language or file" placeholder="Search by language or model" value={search}
                            onChange={(event) => onSearch(event.target.value)} />
                    </div>
                    <div className="model-filters" role="group" aria-label="Filter models">
                        {[
                            ["all", "All"],
                            ["installed", "Installed"],
                            ["available", "Available"]
                        ].map(([value, name]) => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{name}</button>)}
                    </div>
                </div>
            )}

            {downloading && (
                <div className="model-transfer" aria-live="polite">
                    <div className="model-transfer-heading">
                        <div>
                            <strong>{cancelling ? "Cancelling" : progress?.phase === "verifying" ? "Verifying" : progress?.phase === "connecting" ? "Connecting to" : "Downloading"} {activeModel?.name || "model"}</strong>
                            <p>{cancelling ? "Cleaning up an unfinished download." : progress?.phase === "downloading" ? `${sizeText(progress.received)} of ${sizeText(progress.total)}` : progress?.phase === "verifying" ? "Checking model integrity before installation." : "Preparing the model download."}</p>
                        </div>
                        <button className="secondary-button" disabled={cancelling} onClick={onCancel}>
                            {cancelling ? "Cancelling..." : "Cancel download"}
                        </button>
                    </div>
                    <div className="model-progress">
                        <progress max={100} value={percentage} aria-label="Model download progress" />
                        <span>{percentage}%</span>
                    </div>
                </div>
            )}

            {feedback && <p className={`model-feedback ${feedback.error ? "model-feedback-error" : ""}`} role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}

            {inventory ? (
                <div className="model-list" role="region" aria-label="Compatible model packs" tabIndex={0}>
                    {visible.map((model) => (
                        <article className="model-row" key={model.id}>
                            <div className="model-description">
                                <h3>{model.name}</h3>
                                <p>{model.shared ? "Required for all speech recognition"
                                    : `${model.baseNames.length} ${model.baseNames.length === 1 ? "language" : "languages"}${model.languageOptions.length > model.baseNames.length ? ` · ${model.languageOptions.length} options` : ""}`}</p>
                                <span className="model-filename">{model.file}</span>
                            </div>
                            <div className="model-details">
                                <span className={`model-status model-status-${model.status}`}><i />{model.status === "installed" ? "Installed" : model.status === "invalid" ? "Needs repair" : "Not installed"}</span>
                                <span>{model.status === "installed" ? `${sizeText(model.installedBytes)} on disk` : `${sizeText(model.archiveBytes)} download`}</span>
                            </div>
                            <div className="model-actions">
                                {model.status !== "installed" && <button className="secondary-button model-download-button" disabled={busy} onClick={() => onDownload(model.id)}
                                    aria-label={`${model.status === "invalid" ? "Repair" : "Download"} ${model.name}`}>
                                    {model.status === "invalid" ? "Repair" : "Download"}
                                </button>}
                                {model.status !== "missing" && <button className="secondary-button model-remove-button" disabled={busy} onClick={() => onRemove(model.id)} aria-label={`Remove ${model.name}`}>Remove</button>}
                            </div>
                        </article>
                    ))}
                    {!visible.length && <div className="model-empty">
                        <h3>No matching models</h3>
                        <p>Try another language or show all compatible packs.</p>
                        <button className="secondary-button" onClick={() => { onSearch(""); setFilter("all"); }}>Clear filters</button>
                    </div>}
                </div>
            ) : (
                <p className="model-loading" role="status">{busy ? "Checking model files..." : "The model list is unavailable. Refresh to try again."}</p>
            )}

            <footer className="models-footer">
                <span>Verified TinyASR release · Engine v{inventory?.engineVersion || 10} · Hugging Face</span>
                <span>A language pack installs the shared voice detection model if needed. Transcription works offline.</span>
            </footer>
        </section>
    );
}
