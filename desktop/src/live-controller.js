const MAX_PENDING_BYTES = 320_000; // Bound queued audio to 10 seconds.

async function invoke(action) {
    const response = await action();
    if (response?.ok !== true) throw new Error(response?.error || "Could not communicate with TinyASR.");
    return response.data;
}

function microphoneError(error) {
    if (["NotAllowedError", "SecurityError"].includes(error.name)) {
        return "Microphone access was denied. Enable microphone access in Windows Settings and try again.";
    }
    if (error.name === "NotFoundError") return "No microphone was found. Connect a microphone and try again.";
    if (error.name === "NotReadableError") return "The microphone is unavailable. Check the device and try again.";
    return "Could not open the microphone. Check your sound settings and try again.";
}

export class LiveController {
    constructor({ onStatus, onUpdate, onLevel, onDone }) {
        this.id = crypto.randomUUID();
        this.api = window.tinyASR;
        this.onStatus = onStatus;
        this.onUpdate = onUpdate;
        this.onLevel = onLevel;
        this.onDone = onDone;
        this.closed = false;
        this.stopping = false;
        this.queue = Promise.resolve();
        this.pendingBytes = 0;
        this.stream = null;
        this.context = null;
        this.node = null;
    }

    async start(language) {
        try {
            if (!this.api?.startLive) throw new Error("Restart TinyASR in its Electron desktop window.");
            this.unsubscribe = this.api.onLiveEvent((update) => {
                if (this.closed || update.id !== this.id) return;
                if (update.type === "end") {
                    if (update.text) this.finish(update.text);
                } else {
                    this.onUpdate(update);
                }
            });
            await invoke(() => this.api.startLive(this.id, language));
            if (this.closed) return;
            this.onStatus("microphone");
            try {
                this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
            } catch (error) {
                throw new Error(microphoneError(error), { cause: error });
            }
            if (this.closed) {
                this.releaseMicrophone();
                return;
            }
            for (const track of this.stream.getAudioTracks()) {
                track.addEventListener("ended", () => this.finish("The microphone was disconnected. Start a new session."), { once: true });
            }
            this.context = new AudioContext({ sampleRate: 16000 });
            if (this.context.sampleRate !== 16000) throw new Error("The microphone could not be configured for 16 kHz audio.");
            await this.context.audioWorklet.addModule(`${import.meta.env.BASE_URL}pcm-capture.js`);
            if (this.closed) return;
            this.node = new AudioWorkletNode(this.context, "pcm-capture", {
                channelCount: 1, channelCountMode: "explicit", outputChannelCount: [1]
            });
            this.node.port.onmessage = ({ data }) => {
                if (data.type === "flushed") this.resolveFlush?.();
                else if (!this.closed && data.type === "pcm") this.enqueue(data.pcm, data.level);
            };
            this.node.onprocessorerror = () => this.finish("Microphone capture stopped unexpectedly. Start a new session.");
            this.source = this.context.createMediaStreamSource(this.stream);
            this.source.connect(this.node);
            this.node.connect(this.context.destination); // processor outputs silence
            await this.context.resume();
            if (!this.closed) this.onStatus("listening");
        } catch (error) {
            await this.finish(error.message || "Could not start live transcription.");
        }
    }

    enqueue(pcm, level) {
        this.onLevel(level, pcm.byteLength / 32000);
        this.pendingBytes += pcm.byteLength;
        if (this.pendingBytes > MAX_PENDING_BYTES) {
            this.finish("TinyASR could not keep up with the microphone. Try closing other applications, then start again.");
            return;
        }
        // Await each IPC write in order; never send an unbounded burst of chunks.
        this.queue = this.queue.then(async () => {
            if (!this.closed) await invoke(() => this.api.sendLiveAudio(this.id, pcm));
        }).catch((error) => {
            this.finish(error.message);
        }).finally(() => { this.pendingBytes -= pcm.byteLength; });
    }

    async stop() {
        if (this.closed || this.stopping) return;
        this.stopping = true;
        this.onStatus("stopping");
        try {
            // Flush the worklet's last partial block before closing the pipe.
            await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error("Could not flush the microphone audio.")), 3000);
                this.resolveFlush = () => { clearTimeout(timeout); resolve(); };
                this.node.port.postMessage("flush");
            });
            this.releaseMicrophone();
            await this.queue;
            if (this.closed) return;
            await invoke(() => this.api.stopLive(this.id));
            await this.finish("", true, true);
        } catch (error) {
            await this.finish(error.message);
        }
    }

    releaseMicrophone() {
        this.stream?.getTracks().forEach((track) => track.stop());
        this.stream = null;
        this.source?.disconnect();
        this.node?.disconnect();
        this.node?.port.close();
        this.source = null;
        this.node = null;
        if (this.context && this.context.state !== "closed") this.context.close().catch(() => {});
        this.context = null;
    }

    async finish(error = "", notify = true, completed = false) {
        if (this.closed) return;
        this.closed = true;
        this.releaseMicrophone();
        this.unsubscribe?.();
        try { await this.api?.cancelLive?.(this.id); } catch { /* app may be closing */ }
        if (notify) this.onDone(error, completed);
    }
}
