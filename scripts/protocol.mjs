// Regenerate the client message types from the Rust definitions.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

execFileSync("cargo", ["test", "--locked", "-p", "dadis-protocol", "typescript"], {
  cwd: fileURLToPath(new URL("../", import.meta.url)),
  env: { ...process.env, DADIS_WRITE_PROTOCOL: "1" },
  stdio: "inherit",
});
