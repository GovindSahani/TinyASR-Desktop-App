const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tinyASR", {
    ping: () => ipcRenderer.invoke("ping"),
    selectAudio: () => ipcRenderer.invoke("audio:select"),
    transcribe: (language) => ipcRenderer.invoke("audio:transcribe", language)
});
