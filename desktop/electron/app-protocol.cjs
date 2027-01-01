const path = require("node:path");
const { readFile } = require("node:fs/promises");

const appScheme = "tinyasr";
const packagedOrigin = `${appScheme}://app`;
const developmentOrigin = "http://localhost:5173";
const contentTypes = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2"
};

function isAppUrl(url, origin) {
    return typeof url === "string" && (url === origin || url.startsWith(`${origin}/`));
}

function resolveRendererAsset(root, requestUrl) {
    if (!isAppUrl(requestUrl, packagedOrigin)) return null;
    try {
        const url = new URL(requestUrl);
        const pathname = decodeURIComponent(url.pathname || "/");
        if (pathname === "/") return { file: path.join(root, "index.html"), type: contentTypes[".html"] };
        // Only compiled renderer assets are served, never application code,
        // model weights or any arbitrary path on disk.
        const segments = pathname.slice(1).split("/");
        if (!pathname.startsWith("/") || segments.some((s) => !s || s === "." || s === ".." || /[\\:%\u0000-\u001f]/.test(s))) return null;
        const file = path.resolve(root, ...segments);
        const relative = path.relative(root, file);
        const type = contentTypes[path.extname(file).toLowerCase()];
        if (!type || !relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
        return { file, type };
    } catch {
        return null;
    }
}

function createRendererHandler(root) {
    return async (request) => {
        if (request.method !== "GET") return new Response(null, { status: 405 });
        const asset = resolveRendererAsset(root, request.url);
        if (!asset) return new Response(null, { status: 404 });
        try {
            const data = await readFile(asset.file);
            return new Response(data, { headers: {
                "Content-Type": asset.type,
                "X-Content-Type-Options": "nosniff",
                "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'"
            } });
        } catch {
            return new Response(null, { status: 404 });
        }
    };
}

module.exports = { appScheme, packagedOrigin, developmentOrigin, isAppUrl, resolveRendererAsset, createRendererHandler };
