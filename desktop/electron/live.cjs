const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { UserError } = require("./errors.cjs");
const { getInferenceConfig } = require("./transcription.cjs");

// One child process and one native inference session per microphone recording.
class LiveSession {
    constructor(owner, id, onClose) {
        this.owner = owner;
        this.id = id;
        this.onClose = onClose;
        this.child = null;
        this.ready = false;
        this.stopping = false;
        this.cancelled = false;
        this.finished = false;
        this.writing = false;
        this.error = null;
        this.diagnostics = "";
        this.closed = new Promise((resolve) => { this.resolveClosed = resolve; });
    }

    send(type, text) {
        if (!this.owner.isDestroyed()) {
            this.owner.send("live:event", { id: this.id, type, text });
        }
    }

    async start(language) {
        const { executable, modelPath, vadPath } = await getInferenceConfig(language);
        if (this.finished || this.cancelled) throw new UserError("Live transcription cancelled.");
        const child = spawn(executable, [modelPath, vadPath, language, "--stream"], {
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"]
        });
        this.child = child;
        const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (data) => {
            this.diagnostics = (this.diagnostics + data).slice(-4096);
        });
        child.stdin.on("error", () => {
            if (!this.cancelled && !this.finished) this.fail("The microphone stream was interrupted. Start a new session.");
        });
        child.on("error", (error) => {
            console.error("Live TinyASR process:", error);
            this.fail("Could not start the TinyASR engine. Rebuild the CLI and try again.");
        });
        child.once("close", (code) => {
            lines.close();
            if (!this.cancelled && (!this.stopping || code !== 0)) {
                this.error ||= this.ready
                    ? "Live transcription stopped unexpectedly. Start a new session."
                    : "Could not load the streaming engine. Rebuild the CLI and check the language model.";
            }
            this.finish();
        });

        const ready = new Promise((resolve) => {
            lines.on("line", (line) => {
                if (this.cancelled) return;
                if (line === "ready" && !this.ready) {
                    this.ready = true;
                    resolve(true);
                    return;
                }
                const separator = line.indexOf("\t");
                const type = line.slice(0, separator);
                if (this.ready && separator >= 0 && ["commit", "partial", "replace"].includes(type)) {
                    this.send(type, line.slice(separator + 1));
                }
            });
        });
        this.timer = setTimeout(() => this.fail("The language model took too long to load. Try again."), 30_000);
        const started = await Promise.race([ready, this.closed.then(() => false)]);
        clearTimeout(this.timer);
        if (!started || this.finished || this.cancelled) {
            throw new UserError(this.error || "Live transcription cancelled.");
        }
    }

    async write(pcm) {
        if (!this.ready || this.finished || this.stopping || this.cancelled) throw new UserError("The microphone session is not running.");
        if (!(pcm instanceof ArrayBuffer) || pcm.byteLength === 0 || pcm.byteLength > 6400 || pcm.byteLength % 2) {
            throw new UserError("Invalid microphone audio chunk.");
        }
        if (this.writing) throw new UserError("Microphone audio arrived too quickly.");
        this.writing = true;
        try {
            await new Promise((resolve, reject) => this.child.stdin.write(Buffer.from(pcm), (error) => error ? reject(error) : resolve()));
        } catch (error) {
            this.fail("Could not send audio to the TinyASR engine.");
            throw new UserError(this.error, { cause: error });
        } finally {
            this.writing = false;
        }
    }

    async stop() {
        if (!this.ready || this.finished || this.cancelled || this.writing) throw new UserError("The microphone session is not ready to stop.");
        if (!this.stopping) {
            this.stopping = true;
            this.timer = setTimeout(() => this.fail("The engine took too long to finish the transcript."), 60_000);
            this.child.stdin.end();
        }
        await this.closed;
        if (this.error) throw new UserError(this.error);
    }

    fail(message) {
        this.error ||= message;
        this.cancel();
    }

    cancel() {
        if (this.finished) return;
        this.cancelled = true;
        if (this.child) this.child.kill();
        else this.finish();
    }

    finish() {
        if (this.finished) return;
        this.finished = true;
        clearTimeout(this.timer);
        if (this.error && this.diagnostics) console.error(this.diagnostics);
        this.onClose(this);
        this.send("end", this.error || "");
        this.resolveClosed();
    }
}

module.exports = { LiveSession };
