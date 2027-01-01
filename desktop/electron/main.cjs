const { app, BrowserWindow, dialog, ipcMain, screen } = require("electron");
const { stat } = require("node:fs/promises");
const path = require("node:path");
const { transcribeAudio } = require("./transcription.cjs");

let selectedAudioPath = null;
let selecting = false;
let activeTranscription = null;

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

ipcMain.handle("audio:select", async (event) => {
    if (selecting || activeTranscription) {
        throw new Error("Finish the current operation first.");
    }

    selecting = true;
    try {
        const result = await dialog.showOpenDialog(
            BrowserWindow.fromWebContents(event.sender),
            {
                title: "Choose a WAV recording",
                properties: ["openFile"],
                filters: [{ name: "WAV audio", extensions: ["wav"] }]
            }
        );

        if (result.canceled || !result.filePaths.length) {
            return null;
        }

        const filePath = result.filePaths[0];
        if (path.extname(filePath).toLowerCase() !== ".wav") {
            throw new Error("Choose a WAV audio file.");
        }

        const info = await stat(filePath);
        if (!info.isFile()) {
            throw new Error("Choose a valid audio file.");
        }

        // The renderer gets display information, not the ability to run arbitrary paths.
        selectedAudioPath = filePath;
        return { name: path.basename(filePath), size: info.size };
    } finally {
        selecting = false;
    }
});

ipcMain.handle("audio:transcribe", async (_event, language) => {
    if (selecting || activeTranscription) {
        throw new Error("Finish the current operation first.");
    }
    if (!selectedAudioPath) {
        throw new Error("Choose an audio file first.");
    }

    activeTranscription = new AbortController();
    try {
        return await transcribeAudio(selectedAudioPath, language, activeTranscription.signal);
    } finally {
        activeTranscription = null;
    }
});

app.whenReady().then(createWindow);

app.on("before-quit", () => {
    activeTranscription?.abort();
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});
