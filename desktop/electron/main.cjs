const { app, BrowserWindow, dialog, ipcMain, screen } = require("electron");
const { stat } = require("node:fs/promises");
const path = require("node:path");
const { transcribeAudio } = require("./transcription.cjs");
const { audioExtensions, videoExtensions, supportedExtensions } = require("./media.cjs");
const { UserError, handleRequest } = require("./errors.cjs");

let selectedAudioPath = null;
let selecting = false;
let activeTranscription = null;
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

    window.loadURL("http://localhost:5173");
}

ipcMain.handle("ping", () => {
    return "Hello from Electron!";
});

ipcMain.handle("audio:select", handleRequest("Could not open the file picker. Please try again.", async (event) => {
    if (selecting || activeTranscription) {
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
    if (selecting || activeTranscription) {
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

app.whenReady().then(createWindow);

app.on("before-quit", (event) => {
    if (activeTranscription) {
        // Let the child process stop and the temporary conversion file be removed.
        event.preventDefault();
        quitRequested = true;
        activeTranscription.abort();
    }
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});
