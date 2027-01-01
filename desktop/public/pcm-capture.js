/* global AudioWorkletProcessor, registerProcessor */

// Runs on the audio thread. The AudioContext provides 16 kHz mono audio.
class PcmCapture extends AudioWorkletProcessor {
    constructor() {
        super();
        this.buffer = new ArrayBuffer(6400); // 200 ms at 16 kHz, 16-bit
        this.view = new DataView(this.buffer);
        this.count = 0;
        this.energy = 0;
        this.running = true;
        this.port.onmessage = ({ data }) => {
            if (data === "flush") {
                this.running = false;
                this.emit();
                this.port.postMessage({ type: "flushed" });
            }
        };
    }

    emit() {
        if (!this.count) return;
        const pcm = this.buffer.slice(0, this.count * 2);
        const level = Math.sqrt(this.energy / this.count);
        this.port.postMessage({ type: "pcm", pcm, level }, [pcm]);
        this.count = 0;
        this.energy = 0;
    }

    process(inputs) {
        if (!this.running) return false;
        const samples = inputs[0]?.[0];
        if (!samples) return true;
        for (const value of samples) {
            const sample = Math.max(-1, Math.min(1, value));
            this.energy += sample * sample;
            this.view.setInt16(this.count * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
            if (++this.count === 3200) this.emit();
        }
        // Output is silence; microphone sound is never played through speakers.
        return true;
    }
}

registerProcessor("pcm-capture", PcmCapture);
