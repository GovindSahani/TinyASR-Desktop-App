const { cp, copyFile, lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } = require("node:fs/promises");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

const desktop = path.resolve(__dirname, "..");
const project = path.dirname(desktop);
const output = path.join(desktop, "out");

async function requireRegularFile(file) {
    if (!(await stat(file).catch(() => null))?.isFile()) throw new Error(`Required build file is missing: ${file}`);
}

async function build() {
    if (process.platform !== "win32" || process.arch !== "x64") {
        throw new Error("This packaging script currently supports Windows x64 build machines only.");
    }
    const manifest = JSON.parse(await readFile(path.join(desktop, "package.json"), "utf8"));
    const electronExecutable = require("electron");
    const electronRuntime = path.dirname(electronExecutable);
    const renderer = path.join(desktop, "dist");
    const nativeTarget = path.join(project, "cli", "target", "packaged");
    const target = "x86_64-pc-windows-msvc";
    const nativeExecutable = path.join(nativeTarget, target, "release", "tinyasr-cli.exe");

    await requireRegularFile(electronExecutable);
    for (const file of ["index.html", "pcm-capture.js"]) await requireRegularFile(path.join(renderer, file));

    // Compile the matching engine. Static CRT linking avoids a separate
    // Visual C++ runtime requirement for the CLI on supported Windows systems.
    console.log("Building the Windows x64 TinyASR engine...");
    const flags = [process.env.RUSTFLAGS, "-C target-feature=+crt-static"].filter(Boolean).join(" ");
    const env = { ...process.env, RUSTFLAGS: flags };
    if (env.CARGO_ENCODED_RUSTFLAGS) throw new Error("Unset CARGO_ENCODED_RUSTFLAGS before packaging so the static runtime flag is applied.");
    const cargo = spawnSync("cargo", ["build", "--release", "--locked", "--target", target,
        "--target-dir", nativeTarget, "--manifest-path", path.join(project, "cli", "Cargo.toml")],
    { stdio: "inherit", cwd: project, env });
    if (cargo.error || cargo.status !== 0) throw new Error("Could not build TinyASR CLI.", { cause: cargo.error });
    await requireRegularFile(nativeExecutable);

    await mkdir(output, { recursive: true });
    if (!(await lstat(output)).isDirectory() || (await lstat(output)).isSymbolicLink()) throw new Error("Output must be a regular directory.");
    const releaseName = `TinyASR-Desktop-${manifest.version}-win-x64`;
    // Reserve a new directory atomically. Do not rename the entire populated
    // folder: Windows antivirus/indexing may hold open runtime files.
    let staging;
    for (let i = 1; ; i++) {
        const candidate = path.join(output, i === 1 ? releaseName : `${releaseName}-${i}`);
        try {
            await mkdir(candidate);
            staging = candidate;
            break;
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
        }
    }
    try {
        console.log("Copying Electron and the application...");
        await cp(electronRuntime, staging, {
            recursive: true,
            filter: (source) => path.relative(electronRuntime, source) !== path.join("resources", "default_app.asar")
        });

        const resources = path.join(staging, "resources");
        const appDirectory = path.join(resources, "app");
        const electronDirectory = path.join(appDirectory, "electron");
        const binDirectory = path.join(resources, "bin");
        const licenseDirectory = path.join(resources, "licenses");
        await Promise.all([electronDirectory, binDirectory, licenseDirectory].map((dir) => mkdir(dir, { recursive: true })));
        await writeFile(path.join(appDirectory, "package.json"), JSON.stringify({
            name: "tinyasr-desktop", productName: "TinyASR Desktop", version: manifest.version,
            private: true, main: "electron/main.cjs"
        }, null, 2) + "\n");
        for (const entry of await readdir(path.join(desktop, "electron"), { withFileTypes: true })) {
            if (entry.isFile() && /\.(cjs|json)$/.test(entry.name) && !entry.name.endsWith(".test.cjs")) {
                await copyFile(path.join(desktop, "electron", entry.name), path.join(electronDirectory, entry.name));
            }
        }
        await cp(renderer, path.join(appDirectory, "dist"), { recursive: true });
        await copyFile(nativeExecutable, path.join(binDirectory, "tinyasr-cli.exe"));
        await copyFile(path.join(project, "engine", "LICENSE"), path.join(licenseDirectory, "TinyASR-LICENSE.txt"));
        for (const name of ["react", "react-dom", "scheduler"]) {
            await copyFile(path.join(desktop, "node_modules", name, "LICENSE"), path.join(licenseDirectory, `${name}-LICENSE.txt`));
        }
        await writeFile(path.join(staging, "START-HERE.txt"), [
            `TinyASR Desktop ${manifest.version} — Windows x64`, "",
            "Keep this entire folder together. Double-click TinyASR Desktop.exe.",
            "Node.js, Rust and a development server are not needed on the target computer.",
            "Install a speech model and voice activity detection from the Models tab.",
            "Downloads require internet; transcription and export are local.",
            "Models are stored under %APPDATA%\\TinyASR Desktop\\models, not in this folder.",
            "FFmpeg is not bundled. For MP3/video conversion, install FFmpeg and add it to PATH, then restart the app.",
            "Compatible 16 kHz mono PCM WAV files and microphone transcription do not need FFmpeg.",
            "This portable preview is not code-signed and does not include an installer.",
            "Third-party notices are included alongside Electron and in resources\\licenses.", ""
        ].join("\r\n"));

        // The branded launcher is created only after all resources are copied.
        await rename(path.join(staging, path.basename(electronExecutable)), path.join(staging, "TinyASR Desktop.exe"));
        const destination = staging;
        staging = null;
        console.log(`\nWindows build ready:\n${path.join(destination, "TinyASR Desktop.exe")}\nKeep the entire release folder together.`);
    } finally {
        // Only remove the temporary directory this invocation created.
        if (staging && path.dirname(path.resolve(staging)) === output && path.basename(staging).startsWith(releaseName)) {
            await rm(staging, { recursive: true, force: true });
        }
    }
}

build().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
