// The C compiler for SQLite. Rust links the server for Linux itself, but cannot compile C.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const name = "zig-x86_64-windows-0.17.1";
const sha256 =
  "b03f477a1943673e02aca0f570e8030dffd536ce1f45cbc4d3326ec31159562e";
const tools = fileURLToPath(new URL("../../tools/zig/", import.meta.url));

// Download the compiler once into the git-ignored tools folder. Other systems use their own Zig.
async function folder() {
  if (process.platform !== "win32") return "";
  const ready = path.join(tools, name);
  if (existsSync(path.join(ready, "zig.exe"))) return ready;
  console.log("Скачиваем компилятор Zig, около 100 МБ. Это нужно один раз.");
  const response = await fetch(
    `https://ziglang.org/download/0.17.1/${name}.zip`,
  );
  if (!response.ok)
    throw new Error("Не удалось скачать Zig: " + response.status);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== sha256)
    throw new Error("Файл Zig повреждён. Повторите команду.");
  mkdirSync(tools, { recursive: true });
  const file = path.join(tools, "zig.zip");
  writeFileSync(file, archive);
  // This tar comes with Windows. The one from Git cannot read ZIP files.
  const tar = path.join(process.env.SystemRoot, "System32", "tar.exe");
  execFileSync(tar, ["-xf", file, "-C", tools], { stdio: "inherit" });
  rmSync(file);
  return ready;
}

// Environment for cargo build --target x86_64-unknown-linux-musl.
export async function compilerEnv() {
  // Windows keeps the name of this variable as Path.
  const key =
    Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ??
    "PATH";
  const extra = await folder();
  return {
    [key]: extra ? extra + path.delimiter + process.env[key] : process.env[key],
    CC_x86_64_unknown_linux_musl: "zig cc -target x86_64-linux-musl",
    AR_x86_64_unknown_linux_musl: "zig ar",
    // Zig names targets differently, so the usual flags are replaced with these.
    CRATE_CC_NO_DEFAULTS: "1",
    CFLAGS_x86_64_unknown_linux_musl: "-O2 -fPIC -fno-sanitize=undefined",
  };
}
