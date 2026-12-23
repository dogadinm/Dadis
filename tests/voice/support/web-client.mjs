// The production client for a local server, built in memory and served on a free port.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const mime = {
  js: "text/javascript",
  css: "text/css",
  html: "text/html",
  woff2: "font/woff2",
  svg: "image/svg+xml",
};

async function buildClient(origin, backend) {
  const root = new URL("../../../client/", import.meta.url);
  const require = createRequire(new URL("package.json", root));
  const { build } = await import(pathToFileURL(require.resolve("vite")));
  const result = await build({
    root: fileURLToPath(root),
    envDir: false,
    logLevel: "warn",
    define: {
      "import.meta.env.VITE_DADIS_VOICE_BACKEND": JSON.stringify(backend),
      "import.meta.env.VITE_DADIS_SERVER_URL": JSON.stringify(origin),
    },
    build: { write: false },
  });
  const assets = new Map();
  for (const { output } of [result].flat()) {
    for (const file of output) {
      assets.set(
        "/" + file.fileName,
        file.type === "chunk" ? file.code : file.source,
      );
    }
  }
  assets.set("/dadis.svg", await readFile(new URL("public/dadis.svg", root)));
  return assets;
}

export async function serveClient(origin, backend, onUnexpectedRequest) {
  const assets = await buildClient(origin, backend);
  const server = createServer((request, response) => {
    const file = request.url === "/" ? "/index.html" : request.url;
    // The LiveKit engine must never be loaded for a Cloudflare server.
    const forbidden = backend === "cloudflare" && file.includes("/livekit-");
    if (!assets.has(file) || forbidden) {
      onUnexpectedRequest(file);
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": mime[file.split(".").pop()] });
    response.end(assets.get(file));
  });
  // The native server gives tokens only to the app and to the port of the Vite dev server.
  const port = backend === "vps" ? 1420 : 0;
  await new Promise((resolve, reject) =>
    server.on("error", reject).listen(port, "127.0.0.1", resolve),
  );
  return {
    url: "http://127.0.0.1:" + server.address().port,
    close: () => server.close(),
  };
}
