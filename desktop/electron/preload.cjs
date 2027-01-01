const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tinyASR", {
    ping: () => ipcRenderer.invoke("ping"),
    selectAudio: () => ipcRenderer.invoke("audio:select"),
    transcribe: (language) => ipcRenderer.invoke("audio:transcribe", language),
    onTranscriptionStage: (callback) => {
        const listener = (_event, stage) => callback(stage);
        ipcRenderer.on("audio:stage", listener);
        return () => { ipcRenderer.removeListener("audio:stage", listener); };
    }
});
