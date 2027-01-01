const { app, BrowserWindow, dialog, ipcMain, protocol, screen } = require("electron");
const { stat, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { transcribeAudio } = require("./transcription.cjs");
const { audioExtensions, videoExtensions, supportedExtensions } = require("./media.cjs");
const { UserError, handleRequest } = require("./errors.cjs");
const { LiveSession } = require("./live.cjs");
const { createExportContent } = require("./transcript-export.cjs");
const { modelById, inspectModel, listModels, downloadModel, removeModel } = require("./models.cjs");
const { runtimePaths } = require("./runtime-paths.cjs");
const { appScheme, packagedOrigin, developmentOrigin, isAppUrl, createRendererHandler } = require("./app-protocol.cjs");

const appOrigin = app.isPackaged ? packagedOrigin : developmentOrigin;
if (app.isPackaged) {
    // A secure, standard origin is needed for getUserMedia, AudioWorklet and
    // crypto.randomUUID. No HTTP server or privileged filesystem access.
    protocol.registerSchemesAsPrivileged([{ scheme: appScheme, privileges: {
        standard: true, secure: true, supportFetchAPI: true, corsEnabled: true
    } }]);
}

let mainContents = null;

let selectedAudioPath = null;
let selecting = false;
let exporting = false;
let activeTranscription = null;
let activeLive = null;
let activeModelOperation = null;
let quitRequested = false;

function createWindow() {
    // Electron reports the usable display area in logical pixels, accounting
    // for Windows display scaling and the taskbar.
    const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize;
    const width = Math.min(1180, screenWidth - 32);
    const height = Math.min(780, screenHeight - 32);

    const window = new BrowserWindow({
        width,
        height,
        minWidth: Math.min(760, width),
        minHeight: Math.min(620, height),
        autoHideMenuBar: true,
        title: "TinyASR Desktop",
        webPreferences: {
            preload: path.join(__dirname, "preload.cjs"),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true
        }
    });

    const contents = window.webContents;
    mainContents = contents;
    const trusted = (candidate) => candidate === contents && !candidate.isDestroyed() && isAppUrl(candidate.getURL(), appOrigin);
    const microphoneAllowed = (candidate) => trusted(candidate) && activeLive?.owner === candidate && activeLive.ready && !activeLive.cancelled;
    // Only this local application may request microphone access; not camera,
    // screen sharing or external pages.
    contents.session.setPermissionCheckHandler((candidate, permission, origin, details) =>
        Boolean(microphoneAllowed(candidate) && isAppUrl(origin, appOrigin) && details.isMainFrame && permission === "media" && details.mediaType === "audio")
    );
    contents.session.setPermissionRequestHandler((candidate, permission, callback, details) => {
        callback(Boolean(microphoneAllowed(candidate) && permission === "media" && details.isMainFrame &&
            isAppUrl(details.requestingUrl, appOrigin) &&
            details.mediaTypes?.length === 1 && details.mediaTypes[0] === "audio"));
    });
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, url) => {
        if (!isAppUrl(url, appOrigin)) event.preventDefault();
    });
    const cancelLive = () => {
        if (activeModelOperation?.owner === contents) activeModelOperation.controller?.abort();
        if (activeLive?.owner === contents) activeLive.cancel();
    };
    contents.on("destroyed", cancelLive);
    contents.on("render-process-gone", cancelLive);
    contents.on("did-start-navigation", (event) => {
        if (event.isMainFrame && !event.isInPlace) cancelLive();
    });
    window.loadURL(`${appOrigin}/`).catch((error) => {
        console.error("Could not load TinyASR:", error);
        dialog.showErrorBox("TinyASR Desktop", app.isPackaged
            ? "Could not load the application. Extract a fresh copy of TinyASR Desktop."
            : "Could not load the development server. Start npm run dev and try again.");
        app.quit();
    });
}

function verifySender(event) {
    if (event.sender !== mainContents || !event.senderFrame || event.senderFrame.parent || !isAppUrl(event.senderFrame.url, appOrigin)) {
        throw new UserError("Invalid desktop application request.");
    }
}

ipcMain.handle("ping", () => {
    return "Hello from Electron!";
});

ipcMain.handle("audio:select", handleRequest("Could not open the file picker. Please try again.", async (event) => {
    verifySender(event);
    if (selecting || exporting || activeTranscription || activeLive || activeModelOperation) {
        throw new UserError("Finish the current operation first.");
    }

    selecting = true;
    try {
        const result = await dialog.showOpenDialog(
            BrowserWindow.fromWebContents(event.sender),
            {
                title: "Choose an audio or video file",
                properties: ["openFile"],
                filters: [
                    { name: "Audio and video", extensions: supportedExtensions },
                    { name: "Audio", extensions: audioExtensions },
                    { name: "Video", extensions: videoExtensions }
                ]
            }
        );

        if (result.canceled || !result.filePaths.length) {
            return null;
        }

        const filePath = result.filePaths[0];
        const extension = path.extname(filePath).slice(1).toLowerCase();
        if (!supportedExtensions.includes(extension)) {
            throw new UserError("Choose a supported audio or video file.");
        }

        const info = await stat(filePath).catch((error) => {
            throw new UserError("Could not access this file. Please select it again or choose another file.", { cause: error });
        });
        if (!info.isFile()) {
            throw new UserError("Choose a valid audio or video file.");
        }

        // The renderer gets display information, not the ability to run arbitrary paths.
        selectedAudioPath = filePath;
        return { name: path.basename(filePath), size: info.size, extension };
    } finally {
        selecting = false;
    }
}));

ipcMain.handle("audio:transcribe", handleRequest("Could not complete transcription. Please try again or restart TinyASR.", async (event, language) => {
    verifySender(event);
    if (selecting || exporting || activeTranscription || activeLive || activeModelOperation) {
        throw new UserError("Finish the current operation first.");
    }
    if (!selectedAudioPath) {
        throw new UserError("Choose an audio or video file first.");
    }

    activeTranscription = new AbortController();
    try {
        return await transcribeAudio(selectedAudioPath, language, activeTranscription.signal, (stage) => {
            if (!event.sender.isDestroyed()) event.sender.send("audio:stage", stage);
        });
    } finally {
        activeTranscription = null;
        if (quitRequested) app.quit();
    }
}));

ipcMain.handle("audio:clear", handleRequest("Could not clear the recording. Please try again.", (event) => {
    verifySender(event);
    if (selecting || exporting || activeTranscription || activeLive || activeModelOperation) {
        throw new UserError("Finish the current operation first.");
    }
    selectedAudioPath = null;
    return null;
}));

ipcMain.handle("transcript:export", handleRequest("Could not save the transcript. Choose another location and try again.", async (event, payload) => {
    verifySender(event);
    if (selecting || exporting || activeTranscription || activeLive || activeModelOperation) {
        throw new UserError("Finish the current operation first.");
    }
    if (!payload || !["file", "live"].includes(payload.source) || !["txt", "srt"].includes(payload.format)) {
        throw new UserError("Choose a valid transcript export format.");
    }
    const { format, source } = payload;
    const content = createExportContent(payload);
    // File paths are chosen by the user in a native dialog, never provided by the renderer.
    const name = source === "file" && selectedAudioPath
        ? path.parse(selectedAudioPath).name
        : "microphone-transcript";
    exporting = true;
    try {
        const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
            title: `Export transcript as ${format.toUpperCase()}`,
            defaultPath: path.join(app.getPath("documents"), `${name}.${format}`),
            filters: [{ name: format === "txt" ? "Text document" : "SubRip subtitles", extensions: [format] }]
        });
        if (result.canceled || !result.filePath) return null;
        if (path.extname(result.filePath).toLowerCase() !== `.${format}`) {
            throw new UserError(`Use a .${format} filename to save this transcript.`);
        }
        await writeFile(result.filePath, content, "utf8");
        return { name: path.basename(result.filePath) };
    } finally {
        exporting = false;
    }
}));

function verifyLiveSender(event, id) {
    verifySender(event);
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) {
        throw new UserError("Invalid microphone session request.");
    }
}

function findLive(event, id) {
    verifyLiveSender(event, id);
    if (activeLive?.id !== id || activeLive.owner !== event.sender) throw new UserError("The microphone session has ended.");
    return activeLive;
}

ipcMain.handle("live:start", handleRequest("Could not start live transcription.", async (event, id, language) => {
    verifyLiveSender(event, id);
    if (selecting || exporting || activeTranscription || activeLive || activeModelOperation) throw new UserError("Finish the current operation first.");
    const session = new LiveSession(event.sender, id, (closed) => {
        if (activeLive === closed) activeLive = null;
        if (quitRequested) app.quit();
    });
    activeLive = session;
    try {
        await session.start(language);
    } catch (error) {
        session.cancel();
        await session.closed;
        throw error;
    }
}));

ipcMain.handle("live:chunk", handleRequest("Could not send microphone audio.", (event, id, pcm) => findLive(event, id).write(pcm)));
ipcMain.handle("live:stop", handleRequest("Could not finish live transcription.", (event, id) => findLive(event, id).stop()));
ipcMain.handle("live:cancel", handleRequest("Could not cancel live transcription.", async (event, id) => {
    verifyLiveSender(event, id);
    if (activeLive?.id === id && activeLive.owner === event.sender) {
        const session = activeLive;
        session.cancel();
        await session.closed;
    }
}));

function verifyModelSender(event) {
    verifySender(event);
}

function requireModelIdle() {
    if (selecting || exporting || activeTranscription || activeLive || activeModelOperation) {
        throw new UserError("Finish the current operation first.");
    }
}

function finishModelOperation() {
    activeModelOperation = null;
    if (quitRequested) app.quit();
}

ipcMain.handle("models:list", handleRequest("Could not check local models. Try refreshing the model list.", (event) => {
    verifyModelSender(event);
    return listModels();
}));

ipcMain.handle("models:download", handleRequest("Could not download the model. Try again.", async (event, id) => {
    verifyModelSender(event);
    requireModelIdle();
    modelById(id);
    const controller = new AbortController();
    activeModelOperation = { owner: event.sender, controller };
    try {
        await downloadModel(id, {
            signal: controller.signal,
            onProgress: (progress) => {
                if (!event.sender.isDestroyed()) event.sender.send("models:progress", progress);
            }
        });
        return await listModels();
    } finally {
        finishModelOperation();
    }
}));

ipcMain.handle("models:cancel", handleRequest("Could not cancel the model download.", (event) => {
    verifyModelSender(event);
    if (activeModelOperation?.owner === event.sender) activeModelOperation.controller?.abort();
}));

ipcMain.handle("models:remove", handleRequest("Could not remove the model. Check that its file is not in use.", async (event, id) => {
    verifyModelSender(event);
    requireModelIdle();
    const asset = modelById(id);
    activeModelOperation = { owner: event.sender };
    try {
        if ((await inspectModel(asset)).status === "missing") return await listModels();
        const result = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
            type: "warning",
            title: "Remove model",
            message: `Remove ${asset.name}?`,
            detail: asset.shared
                ? "All languages need this shared model. Transcription will be unavailable until it is downloaded again."
                : "This language pack will no longer be available offline until you download it again. Existing transcripts will not be deleted.",
            buttons: ["Cancel", "Remove model"],
            defaultId: 0,
            cancelId: 0,
            noLink: true
        });
        if (result.response === 1 && !event.sender.isDestroyed() && !quitRequested) await removeModel(id);
        return await listModels();
    } finally {
        finishModelOperation();
    }
}));

// Only one packaged instance may manage the per-user model storage at once.
if (app.isPackaged && !app.requestSingleInstanceLock()) {
    app.quit();
} else {
    app.on("second-instance", () => {
        const window = BrowserWindow.getAllWindows()[0];
        if (window) {
            if (window.isMinimized()) window.restore();
            window.focus();
        }
    });
    app.whenReady().then(() => {
        if (app.isPackaged) protocol.handle(appScheme, createRendererHandler(runtimePaths().rendererDirectory));
        createWindow();
    });
}

app.on("before-quit", (event) => {
    if (activeTranscription || activeLive || activeModelOperation) {
        // Let the child process stop and the temporary conversion file be removed.
        event.preventDefault();
        quitRequested = true;
        activeTranscription?.abort();
        activeLive?.cancel();
        activeModelOperation?.controller?.abort();
    }
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});
