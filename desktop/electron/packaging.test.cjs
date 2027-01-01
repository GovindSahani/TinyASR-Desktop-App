const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { resolveRuntimePaths } = require("./runtime-paths.cjs");
const { isAppUrl, packagedOrigin, developmentOrigin, resolveRendererAsset, createRendererHandler } = require("./app-protocol.cjs");

test("development paths and packaged model storage stay separate", () => {
    const root = path.resolve("source");
    const resourcesPath = path.resolve("installed", "resources");
    const userDataPath = path.resolve("user", "TinyASR Desktop");
    assert.deepEqual(resolveRuntimePaths({ root }), {
        executable: path.join(root, "cli", "target", "release", "tinyasr-cli.exe"),
        modelDirectory: path.join(root, "models"),
        rendererDirectory: path.join(root, "desktop", "dist")
    });
    assert.deepEqual(resolveRuntimePaths({ packaged: true, resourcesPath, userDataPath }), {
        executable: path.join(resourcesPath, "bin", "tinyasr-cli.exe"),
        modelDirectory: path.join(userDataPath, "models"),
        rendererDirectory: path.join(resourcesPath, "app", "dist")
    });
    assert.throws(() => resolveRuntimePaths({ packaged: true }), /Missing packaged/);
});

test("only the configured application origin is trusted", () => {
    assert.equal(isAppUrl(`${packagedOrigin}/`, packagedOrigin), true);
    assert.equal(isAppUrl(packagedOrigin, packagedOrigin), true);
    assert.equal(isAppUrl(`${packagedOrigin}.evil/`, packagedOrigin), false);
    assert.equal(isAppUrl(`${packagedOrigin}@evil/`, packagedOrigin), false);
    assert.equal(isAppUrl(`${developmentOrigin}/`, packagedOrigin), false);
    assert.equal(isAppUrl(`${developmentOrigin}/`, developmentOrigin), true);
    assert.equal(isAppUrl(`${developmentOrigin}0/`, developmentOrigin), false);
});

test("packaged renderer resolves assets but rejects traversal and arbitrary file requests", () => {
    const root = path.resolve("renderer");
    assert.equal(resolveRendererAsset(root, `${packagedOrigin}/`).file, path.join(root, "index.html"));
    assert.equal(resolveRendererAsset(root, `${packagedOrigin}/assets/index-abc.js`).file, path.join(root, "assets", "index-abc.js"));
    assert.equal(resolveRendererAsset(root, `${packagedOrigin}/pcm-capture.js`).type, "text/javascript; charset=utf-8");
    for (const url of [
        `${packagedOrigin}/../%2E%2E%2Fmain.cjs`,
        `${packagedOrigin}/%2E%2E%5Csecret.js`,
        `${packagedOrigin}/C:%5Cwindows%5Ctest.js`,
        `${packagedOrigin}/%00.js`,
        `${packagedOrigin}/models/model.tzf`,
        `${packagedOrigin}/main.cjs`,
        `${packagedOrigin}/package.json`,
        "file:///C:/test.js"
    ]) assert.equal(resolveRendererAsset(root, url), null, url);
});

test("packaged worklet and document responses have correct MIME and security headers", async (t) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "tinyasr-renderer-test-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await writeFile(path.join(directory, "index.html"), "<html>Test</html>");
    await writeFile(path.join(directory, "pcm-capture.js"), "// worklet");
    const handle = createRendererHandler(directory);
    const document = await handle({ method: "GET", url: `${packagedOrigin}/` });
    assert.equal(document.status, 200);
    assert.match(document.headers.get("Content-Security-Policy"), /script-src 'self'/);
    assert.equal(await document.text(), "<html>Test</html>");
    const worklet = await handle({ method: "GET", url: `${packagedOrigin}/pcm-capture.js` });
    assert.equal(worklet.headers.get("Content-Type"), "text/javascript; charset=utf-8");
    assert.equal(await worklet.text(), "// worklet");
    assert.equal((await handle({ method: "GET", url: `${packagedOrigin}/missing.js` })).status, 404);
    assert.equal((await handle({ method: "POST", url: `${packagedOrigin}/` })).status, 405);
});
