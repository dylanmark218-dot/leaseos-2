/**
 * Cross-platform launcher for the Tauri shell.
 *
 * Sets the env the Vite client reads so the website build, which does not go
 * through here, stays free of contract headers and the Agent goals screen.
 * On Windows the platform header is `windows/tauri`; the same script on Linux
 * or macOS names that OS instead of pretending to be Windows.
 */
import { spawn } from "node:child_process";

const mode = process.argv[2];
if (mode !== "dev" && mode !== "build-windows") {
  console.error("Usage: node scripts/desktop.mjs dev|build-windows");
  process.exit(1);
}

const platform = { win32: "windows", darwin: "macos", linux: "linux" }[process.platform];
const env = {
  ...process.env,
  VITE_LEASEOS_SHELL: "tauri",
  ...(platform ? { VITE_LEASEOS_PLATFORM: platform } : {}),
};

const tauriArgs = mode === "build-windows" ? ["build", "--bundles", "nsis"] : ["dev"];
// Node 22 refuses to spawn pnpm.cmd without a shell (EINVAL). On Windows the
// shell finds pnpm.cmd; elsewhere pnpm is an executable.
const child = spawn("pnpm", ["exec", "tauri", ...tauriArgs], {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});

child.on("error", error => {
  console.error(`Could not start the desktop shell: ${error.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});
