const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tinyASR", {
    ping: () => ipcRenderer.invoke("ping"),
    selectAudio: () => ipcRenderer.invoke("audio:select"),
    clearAudio: () => ipcRenderer.invoke("audio:clear"),
    transcribe: (language) => ipcRenderer.invoke("audio:transcribe", language),
    exportTranscript: (payload) => ipcRenderer.invoke("transcript:export", payload),
    startLive: (id, language) => ipcRenderer.invoke("live:start", id, language),
    sendLiveAudio: (id, pcm) => ipcRenderer.invoke("live:chunk", id, pcm),
    stopLive: (id) => ipcRenderer.invoke("live:stop", id),
    cancelLive: (id) => ipcRenderer.invoke("live:cancel", id),
    onLiveEvent: (callback) => {
        const listener = (_event, update) => callback(update);
        ipcRenderer.on("live:event", listener);
        return () => ipcRenderer.removeListener("live:event", listener);
    },
    onTranscriptionStage: (callback) => {
        const listener = (_event, stage) => callback(stage);
        ipcRenderer.on("audio:stage", listener);
        return () => { ipcRenderer.removeListener("audio:stage", listener); };
    }
});
