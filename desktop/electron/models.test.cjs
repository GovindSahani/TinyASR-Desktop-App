const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { gzipSync } = require("node:zlib");
const { mkdtemp, readdir, readFile, writeFile, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { catalog, modelById, modelForLanguage, inspectModel, requireModel, installModelFile, listModels, removeModel } = require("./models.cjs");
const { revision, engineVersion, baseUrl } = require("./model-catalog.cjs");

const payload = Buffer.from("test model bytes for offline validation");
const archive = gzipSync(payload);
const fixture = {
    ...modelById("english"),
    bytes: payload.length,
    archiveBytes: archive.length,
    archiveSha256: createHash("sha256").update(archive).digest("hex"),
    sha256: createHash("sha256").update(payload).digest("hex")
};

async function tempDirectory(t) {
    const directory = await mkdtemp(path.join(os.tmpdir(), "tinyasr-model-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

function fakeResponse(bytes) {
    return async () => new Response(bytes, { headers: { "content-length": String(bytes.length) } });
}

test("only supported languages and model IDs can be selected", () => {
    assert.equal(modelForLanguage("en").id, "english");
    assert.equal(modelForLanguage("hi"), modelForLanguage("mr"));
        assert.equal(modelForLanguage("fr"), modelForLanguage("de"));
    assert.equal(modelForLanguage("en"), modelForLanguage("uk"));
    assert.equal(modelForLanguage("hi-Deva"), modelForLanguage("ur"));
    assert.equal(modelForLanguage("zh-Hans"), modelForLanguage("zh-Hant"));
    assert.equal(modelForLanguage("ar-EG"), modelForLanguage("ar-Gulf"));
    assert.throws(() => modelForLanguage("not-a-language"), /supported spoken language/);
    assert.throws(() => modelById("../arbitrary.exe"), /supported model/);
});

test("missing and corrupt model files are not usable", async (t) => {
    const directory = await tempDirectory(t);
    assert.equal((await inspectModel(fixture, directory)).status, "missing");
    await assert.rejects(requireModel(fixture, directory), /not installed/);
    await writeFile(path.join(directory, fixture.file), Buffer.alloc(payload.length, 1));
    assert.equal((await inspectModel(fixture, directory)).status, "invalid");
    await assert.rejects(requireModel(fixture, directory), /damaged or incompatible/);
});

test("streams, verifies and installs a gzip model; existing valid files skip download", async (t) => {
    const directory = await tempDirectory(t);
    const phases = [];
    await installModelFile(fixture, { directory, fetchImpl: fakeResponse(archive), onProgress: (data) => phases.push(data.phase) });
    assert.deepEqual(await readFile(path.join(directory, fixture.file)), payload);
    assert.equal((await inspectModel(fixture, directory)).status, "installed");
    assert.deepEqual(await readdir(directory), [fixture.file]);
    assert.ok(phases.includes("connecting"));
    assert.ok(phases.includes("downloading"));
    assert.ok(phases.includes("verifying"));
    await installModelFile(fixture, { directory, fetchImpl: () => assert.fail("Already installed") });
});

test("repair replaces an invalid file only after successful verification", async (t) => {
    const directory = await tempDirectory(t);
    const file = path.join(directory, fixture.file);
    const old = Buffer.from("corrupt");
    await writeFile(file, old);
        const modifiedArchive = Buffer.from(archive);
    modifiedArchive[4] ^= 0xff; // Different gzip header, same decoded data.
    await assert.rejects(installModelFile(fixture, { directory, fetchImpl: fakeResponse(modifiedArchive) }), /does not match/);
    assert.deepEqual(await readFile(file), old);
    assert.deepEqual(await readdir(directory), [fixture.file]);
    await installModelFile(fixture, { directory, fetchImpl: fakeResponse(archive) });
    assert.deepEqual(await readFile(file), payload);
});

test("HTTP errors and corrupt gzip downloads leave no partial installation", async (t) => {
    const directory = await tempDirectory(t);
    await assert.rejects(installModelFile(fixture, { directory, fetchImpl: async () => new Response(null, { status: 404 }) }), /HTTP 404/);
    assert.deepEqual(await readdir(directory), []);
    await assert.rejects(installModelFile(fixture, { directory, fetchImpl: fakeResponse(Buffer.from("not gzip")) }), /Could not install/);
    assert.deepEqual(await readdir(directory), []);
});

test("decompression is bounded to the expected file size", async (t) => {
    const directory = await tempDirectory(t);
        const oversized = gzipSync(Buffer.alloc(payload.length + 100));
    await assert.rejects(installModelFile({ ...fixture, archiveBytes: oversized.length,
        archiveSha256: createHash("sha256").update(oversized).digest("hex")
    }, { directory, fetchImpl: fakeResponse(oversized) }), /Could not install/);
    assert.deepEqual(await readdir(directory), []);
});

test("cancellation during download cleans up the temporary file", async (t) => {
    const directory = await tempDirectory(t);
    const controller = new AbortController();
    await assert.rejects(installModelFile(fixture, {
        directory,
        signal: controller.signal,
        fetchImpl: fakeResponse(archive),
        onProgress(data) {
            if (data.phase === "downloading" && data.received > 0) controller.abort();
        }
    }), /Download cancelled/);
    assert.deepEqual(await readdir(directory), []);
});

test("redirects must remain HTTPS", async (t) => {
    const directory = await tempDirectory(t);
    await assert.rejects(installModelFile(fixture, { directory,
        fetchImpl: async () => new Response(null, { status: 302, headers: { location: "http://example.com/model" } })
    }), /Could not install/);
    assert.deepEqual(await readdir(directory), []);
});

test("remove only deletes the requested unpacked model and leaves archives alone", async (t) => {
    const directory = await tempDirectory(t);
    const asset = modelById("english");
    await writeFile(path.join(directory, asset.file), payload);
    await writeFile(path.join(directory, asset.file + ".gz"), archive);
    await writeFile(path.join(directory, modelById("vad").file), payload);
    const before = await listModels(directory);
    assert.equal(before.models.find((item) => item.id === asset.id).status, "invalid");
    await removeModel(asset.id, directory);
    const after = await listModels(directory);
    assert.equal(after.models.find((item) => item.id === asset.id).status, "missing");
    assert.equal(after.models.find((item) => item.id === "vad").status, "invalid");
    assert.deepEqual(await readFile(path.join(directory, asset.file + ".gz")), archive);
});

test("pinned catalogue covers all speech packs and language variants in the version-10 engine manifest", () => {
    const upstream = require("../../engine/models.json");
    const expected = upstream.filter((entry) => entry.version <= engineVersion && entry.model.endsWith(".tzf.gz"));
    const packs = catalog.filter((item) => !item.shared);
    assert.equal(packs.length, 37);
    assert.equal(packs.length, expected.length);
    assert.equal(new Set(packs.flatMap((item) => item.languages)).size, 94);
    assert.equal(new Set(packs.flatMap((item) => item.languages.map((code) => code.split("-")[0]))).size, 73);
    for (const entry of expected) {
        const filename = new URL(entry.model).pathname.split("/").pop().slice(0, -3);
        const asset = packs.find((item) => item.file === filename);
        assert.ok(asset, filename);
        assert.deepEqual(asset.languages, entry.languages);
        assert.equal(asset.version, entry.version);
        assert.match(asset.archiveSha256, /^[a-f0-9]{64}$/);
        assert.ok(asset.archiveBytes > 0);
        for (const code of entry.languages) {
            assert.equal(modelForLanguage(code), asset);
            assert.ok(asset.languageOptions.find((option) => option.code === code && option.name));
        }
    }
    assert.match(revision, /^[a-f0-9]{40}$/);
    assert.ok(baseUrl.includes(revision));
    assert.equal(catalog.filter((asset) => asset.shared).length, 1);
});

test("new model packs use verified archive integrity and retain decoded verification metadata offline", async (t) => {
    const directory = await tempDirectory(t);
    const asset = { ...modelById("fr-de"), archiveBytes: archive.length,
        archiveSha256: createHash("sha256").update(archive).digest("hex") };
    const filePath = path.join(directory, asset.file);
    await writeFile(filePath, payload);
    assert.equal((await inspectModel(asset, directory)).status, "invalid", "Unverified imports must not be silently trusted");
    await installModelFile(asset, { directory, fetchImpl: async (url) => {
        assert.equal(url.href, baseUrl + asset.file + ".gz");
        return new Response(archive);
    } });
    assert.equal((await inspectModel(asset, directory)).status, "installed");
    assert.equal(await requireModel(asset, directory), filePath);
    const names = await readdir(directory);
    assert.equal(names.length, 2);
    assert.ok(names.some((name) => name.endsWith(".verified.json")));
    await writeFile(filePath, Buffer.alloc(payload.length, 2));
    assert.equal((await inspectModel(asset, directory)).status, "invalid");
    await installModelFile(asset, { directory, fetchImpl: fakeResponse(archive) });
    assert.equal((await inspectModel(asset, directory)).status, "installed");
    await removeModel(asset.id, directory);
    assert.deepEqual(await readdir(directory), []);
});

test("new packs reject a valid gzip archive with an incorrect pinned SHA-256", async (t) => {
    const directory = await tempDirectory(t);
    const asset = { ...modelById("fr-de"), archiveBytes: archive.length, archiveSha256: "0".repeat(64) };
    await assert.rejects(installModelFile(asset, { directory, fetchImpl: fakeResponse(archive) }), /does not match/);
    assert.deepEqual(await readdir(directory), []);
});
