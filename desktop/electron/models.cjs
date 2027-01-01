const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const { mkdir, lstat, rename, unlink, readFile, writeFile } = require("node:fs/promises");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createGunzip } = require("node:zlib");
const { UserError } = require("./errors.cjs");

const { runtimePaths } = require("./runtime-paths.cjs");
const { modelDirectory } = runtimePaths();
const { catalog, baseUrl, revision, engineVersion } = require("./model-catalog.cjs");
const maxDecodedBytes = 128 * 1024 * 1024;

function verificationPath(asset, directory) {
    return path.join(directory, `.${asset.file}.verified.json`);
}

async function decodedInfo(asset, directory) {
    // The original three manually downloaded models have known decoded hashes.
    if (asset.sha256 && asset.bytes) return { sha256: asset.sha256, bytes: asset.bytes };
    const filePath = verificationPath(asset, directory);
    const info = await lstat(filePath).catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
    });
    if (!info?.isFile() || info.size > 4096) return null;
    let metadata;
    try { metadata = JSON.parse(await readFile(filePath, "utf8")); }
    catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
    }
    if (metadata?.revision !== revision || metadata?.version !== asset.version ||
        metadata?.archiveSha256 !== asset.archiveSha256 || !/^[a-f0-9]{64}$/.test(metadata?.sha256) ||
        !Number.isSafeInteger(metadata?.bytes) || metadata.bytes <= 0 || metadata.bytes > maxDecodedBytes) return null;
    return metadata;
}

function modelById(id) {
    const asset = catalog.find((item) => item.id === id);
    if (!asset) throw new UserError("Choose a supported model.");
    return asset;
}

function modelForLanguage(language) {
    const model = catalog.find((asset) => asset.languages.includes(language));
    if (!model) throw new UserError("Choose a supported spoken language.");
    return model;
}

async function inspectModel(asset, directory = modelDirectory) {
    const filePath = path.join(directory, asset.file);
    const info = await lstat(filePath).catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
    });
    if (!info) return { status: "missing", installedBytes: 0 };
    if (!info.isFile()) return { status: "invalid", installedBytes: 0 };
    const invalid = { status: "invalid", installedBytes: info.size };
    const expected = await decodedInfo(asset, directory);
    if (!expected || info.size !== expected.bytes) return invalid;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(filePath)) hash.update(chunk);
    return hash.digest("hex") === expected.sha256
        ? { status: "installed", installedBytes: info.size }
        : invalid;
}

async function listModels(directory = modelDirectory) {
    const models = [];
    // Avoid opening dozens of large model files at once when all are installed.
    for (let i = 0; i < catalog.length; i += 4) {
        models.push(...await Promise.all(catalog.slice(i, i + 4).map(async (asset) => {
            const { sha256: _hash, archiveSha256: _archiveHash, ...display } = asset;
            return { ...display, ...await inspectModel(asset, directory) };
        })));
    }
    return { models, engineVersion, installedBytes: models.reduce((total, model) => total + model.installedBytes, 0) };
}

async function requireModel(asset, directory = modelDirectory) {
    const { status } = await inspectModel(asset, directory);
    if (status !== "installed") {
        throw new UserError(`${asset.name} model is ${status === "missing" ? "not installed" : "damaged or incompatible"}. Open Models to download it.`);
    }
    return path.join(directory, asset.file);
}

async function fetchArchive(url, signal, fetchImpl) {
    for (let redirects = 0; redirects <= 5; redirects++) {
        if (url.protocol !== "https:" || url.username || url.password) throw new Error("Unsafe model download URL.");
        const response = await fetchImpl(url, { signal, redirect: "manual", headers: { "accept-encoding": "identity" } });
        if (![301, 302, 303, 307, 308].includes(response.status)) return response;
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (!location) throw new Error("Missing download redirect.");
        url = new URL(location, url);
    }
    throw new Error("Too many model download redirects.");
}

// Stream directly from the gzip response to a temporary decoded file. An
// incomplete or corrupt download never appears as an installed model.
async function installModelFile(asset, { directory = modelDirectory, signal, onProgress = () => {}, fetchImpl = fetch } = {}) {
    if (signal?.aborted) throw new UserError("Download cancelled.");
    if ((await inspectModel(asset, directory)).status === "installed") return;
    await mkdir(directory, { recursive: true });
    const destination = path.join(directory, asset.file);
    const temporary = path.join(directory, `.${asset.file}.${randomUUID()}.partial`);
    const temporaryMetadata = temporary + ".json";
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    let timer;
    let timedOut = false;
    let received = 0;
    let decoded = 0;
    let lastUpdate = 0;
    const hash = createHash("sha256");
    const archiveHash = createHash("sha256");
    const resetTimeout = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { timedOut = true; controller.abort(); }, 60_000);
    };
    try {
        resetTimeout();
        onProgress({ id: asset.id, phase: "connecting", received: 0, total: asset.archiveBytes });
        const response = await fetchArchive(new URL(asset.file + ".gz", baseUrl), controller.signal, fetchImpl);
        if (!response.ok || !response.body) {
            await response.body?.cancel();
            throw new UserError(`The model server returned HTTP ${response.status}. Try again later.`);
        }
        const total = Number(response.headers.get("content-length")) || asset.archiveBytes;
        const maxArchiveBytes = asset.archiveBytes;
        if (total > maxArchiveBytes) {
            await response.body.cancel();
            throw new UserError("The model download is larger than expected. Check for an app update.");
        }
        onProgress({ id: asset.id, phase: "downloading", received: 0, total });
        const progress = new Transform({
            transform(chunk, _encoding, callback) {
                resetTimeout();
                received += chunk.length;
                if (received > maxArchiveBytes) return callback(new Error("Archive exceeds size limit."));
                archiveHash.update(chunk);
                if (Date.now() - lastUpdate >= 100) {
                    lastUpdate = Date.now();
                    onProgress({ id: asset.id, phase: "downloading", received, total });
                }
                callback(null, chunk);
            }
        });
        const verify = new Transform({
            transform(chunk, _encoding, callback) {
                decoded += chunk.length;
                if (decoded > (asset.bytes || maxDecodedBytes)) return callback(new Error("Decoded model exceeds expected size."));
                hash.update(chunk);
                callback(null, chunk);
            }
        });
        await pipeline(Readable.fromWeb(response.body), progress, createGunzip(), verify,
            createWriteStream(temporary, { flags: "wx" }), { signal: controller.signal });
        onProgress({ id: asset.id, phase: "verifying", received, total });
        const decodedHash = hash.digest("hex");
        if (received !== asset.archiveBytes || archiveHash.digest("hex") !== asset.archiveSha256 ||
            !decoded || (asset.bytes && decoded !== asset.bytes) || (asset.sha256 && decodedHash !== asset.sha256)) {
            throw new UserError("The downloaded model does not match the verified release. Try downloading it again.");
        }
        // New packs have a pinned compressed SHA-256; store the resulting
        // decoded digest so offline startup and inference can recheck the file.
        if (!asset.sha256) {
            await writeFile(temporaryMetadata, JSON.stringify({
                revision, version: asset.version, archiveSha256: asset.archiveSha256,
                bytes: decoded, sha256: decodedHash
            }), { flag: "wx" });
        }
        if (controller.signal.aborted) throw new Error("Download aborted.");
        await rename(temporary, destination);
        if (!asset.sha256) await rename(temporaryMetadata, verificationPath(asset, directory));
    } catch (error) {
        if (signal?.aborted) throw new UserError("Download cancelled.");
        if (timedOut) throw new UserError("The model download timed out. Check your internet connection and retry.");
        if (error instanceof UserError) throw error;
        if (["ENOSPC", "EDQUOT"].includes(error.code)) throw new UserError("Not enough disk space to install the model.", { cause: error });
        throw new UserError("Could not install the model. Check your internet connection, available disk space and app version, then retry.", { cause: error });
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        for (const file of [temporary, temporaryMetadata]) {
            await unlink(file).catch((error) => {
                if (error.code !== "ENOENT") console.error("Could not clean up model download:", error);
            });
        }
    }
}

async function downloadModel(id, options = {}) {
    const asset = modelById(id);
    if (!asset.shared) await installModelFile(modelById("vad"), options);
    await installModelFile(asset, options);
}

async function removeModel(id, directory = modelDirectory) {
    const asset = modelById(id);
    const filePath = path.join(directory, asset.file);
    const info = await lstat(filePath).catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
    });
    if (!info) return;
    if (!info.isFile()) throw new UserError("The model path is not a regular file. Check your models folder.");
    await unlink(filePath);
    await unlink(verificationPath(asset, directory)).catch((error) => {
        if (error.code !== "ENOENT") throw error;
    });
}

module.exports = { catalog, modelById, modelForLanguage, inspectModel, listModels, requireModel, installModelFile, downloadModel, removeModel };
