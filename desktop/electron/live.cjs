const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { UserError } = require("./errors.cjs");
const { getInferenceConfig } = require("./transcription.cjs");
const { parseWordEvent, formatWords } = require("./timed-words.cjs");
const { engineRepairMessage } = require("./runtime-paths.cjs");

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
        this.hasWords = false;
        this.closed = new Promise((resolve) => { this.resolveClosed = resolve; });
    }

    send(type, text, words) {
        if (!this.owner.isDestroyed()) {
            this.owner.send("live:event", { id: this.id, type, text, words });
        }
    }

    async start(language) {
        const { executable, modelPath, vadPath } = await getInferenceConfig(language);
        if (this.finished || this.cancelled) throw new UserError("Live transcription cancelled.");
        const child = spawn(executable, [modelPath, vadPath, language, "--stream", "--timed"], {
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
            this.fail(`Could not start the TinyASR engine. ${engineRepairMessage()}`);
        });
        child.once("close", (code) => {
            lines.close();
            if (!this.cancelled && (!this.stopping || code !== 0)) {
                this.error ||= this.ready
                    ? "Live transcription stopped unexpectedly. Start a new session."
                    : `Could not load the streaming engine. Check the language model. ${engineRepairMessage()}`;
            }
            this.finish();
        });

        const ready = new Promise((resolve) => {
            lines.on("line", (line) => {
                if (this.cancelled) return;
                if (line === "ready\twords-v1" && !this.ready) {
                    this.ready = true;
                    resolve(true);
                    return;
                }
                if (!this.ready) {
                    this.fail(`The TinyASR engine is incompatible. ${engineRepairMessage()}`);
                    return;
                }
                try {
                    const { type, words } = parseWordEvent(line);
                    if (type === "replace") this.hasWords = false;
                    const text = formatWords(words, this.hasWords);
                    if (type !== "partial" && words.length) this.hasWords = true;
                    this.send(type, text, type === "partial" ? undefined : words);
                } catch (error) {
                    console.error("Invalid live transcription event:", error);
                    this.fail(`TinyASR returned invalid transcript data. ${engineRepairMessage()}`);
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
