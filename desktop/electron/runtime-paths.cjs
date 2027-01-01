const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..", "..");

function resolveRuntimePaths({ packaged = false, resourcesPath, userDataPath, root = projectRoot } = {}) {
    if (packaged) {
        if (!resourcesPath || !userDataPath) throw new Error("Missing packaged application paths.");
        return {
            executable: path.join(resourcesPath, "bin", "tinyasr-cli.exe"),
            modelDirectory: path.join(userDataPath, "models"),
            rendererDirectory: path.join(resourcesPath, "app", "dist")
        };
    }
    return {
        executable: path.join(root, "cli", "target", "release", "tinyasr-cli.exe"),
        modelDirectory: path.join(root, "models"),
        rendererDirectory: path.join(root, "desktop", "dist")
    };
}

function runtimePaths() {
    // Keep pure Node unit tests independent of the Electron process.
    const app = process.versions.electron ? require("electron").app : null;
    return app?.isPackaged
        ? resolveRuntimePaths({ packaged: true, resourcesPath: process.resourcesPath, userDataPath: app.getPath("userData") })
        : resolveRuntimePaths();
}

function engineRepairMessage() {
    const app = process.versions.electron ? require("electron").app : null;
    return app?.isPackaged ? "Extract a fresh copy of TinyASR Desktop and try again." : "Rebuild the TinyASR CLI and try again.";
}

module.exports = { resolveRuntimePaths, runtimePaths, engineRepairMessage };
