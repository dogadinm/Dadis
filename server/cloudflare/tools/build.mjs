import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const name = process.platform === "win32" ? "worker-build.exe" : "worker-build";
const local = fileURLToPath(
  new URL("../../../tools/rust-worker/bin/" + name, import.meta.url),
);
const build = existsSync(local) ? local : name;

try {
  execFileSync(build, ["--release", ".", "--", "--locked"], {
    stdio: "inherit",
  });
} catch (error) {
  if (error.code === "ENOENT") {
    console.error("Install worker-build 0.9.0 per docs/cloudflare.md.");
  }
  process.exitCode = 1;
}
