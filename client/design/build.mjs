import { build } from "vite";
import react from "@vitejs/plugin-react";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// Build one portable file so the design can be reviewed offline without the call stack.
const root = import.meta.dirname;
const target = resolve(root, "../../target/design");
const result = await build({
  configFile: false,
  plugins: [react()],
  root,
  publicDir: false,
  build: {
    write: false,
    modulePreload: false,
    assetsInlineLimit: 2_000_000,
    cssCodeSplit: false,
  },
});
const assets = (Array.isArray(result) ? result[0] : result).output;
const js = assets.find((file) => file.type === "chunk");
const css = assets.find((file) => file.fileName.endsWith(".css"));
const external = assets.filter(
  (file) =>
    file !== js &&
    file !== css &&
    file.fileName !== "index.html" &&
    !/^assets\/mark-.*\.svg$/.test(file.fileName),
);
if (external.length > 0 || !js || !css) throw new Error("Unexpected assets in the design bundle");
const notices = await Promise.all(
  ["@fontsource-variable/manrope", "react", "react-dom", "lucide-react"].map(
    async (pkg) => await readFile(join(root, "../node_modules", pkg, "LICENSE"), "utf8"),
  ),
);
const mark = await readFile(join(root, "art/mark.svg"), "base64");
const page = (await readFile(join(root, "index.html"), "utf8"))
  .replace("./art/mark.svg", "data:image/svg+xml;base64," + mark)
  .replace("</head>", () => "<style>" + css.source + "</style>\n</head>")
  .replace(
    '<script type="module" src="./main.tsx"></script>',
    () => '<script type="module">' + js.code.replaceAll("</script", "<\\/script") + "</script>",
  )
  .replace("</body>", () => "<!--\n" + notices.join("\n").replaceAll("--", "—") + "\n-->\n</body>");
await mkdir(target, { recursive: true });
const path = join(target, "Dadis-v0.3.html");
await writeFile(path, page);
console.log("Saved", path);
