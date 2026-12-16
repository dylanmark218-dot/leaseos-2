# LeaseOS desktop on Windows

The Tauri 2 shell wraps the existing Vite client. It is the desktop client in the HS5 contract (`docs/hybrid-seam/HS5_CLIENT_CONTRACT.md`): Windows, and the same shell names macOS or Linux when it is built on those systems. The website build does not set `VITE_LEASEOS_SHELL`, so it still sends no contract headers and it has no Agent goals screen.

The tools are free and open source: Node.js, pnpm, Rust, and Tauri. The Windows installer is NSIS, which Tauri bundles. The window uses the WebView2 runtime that current Windows already includes.

## Run it

Prerequisites on the Windows machine:

- Node.js 22 and pnpm 10.34.5 (the `packageManager` field in `package.json`)
- Rust 1.92 or newer, installed with rustup, and the MSVC toolchain. Tauri 2.13, the version this shell uses, does not build on older Rust.
- Visual Studio Build Tools with the “Desktop development with C++” workload
- The WebView2 runtime, if Windows has not already installed it

Start the LeaseOS server, then the shell:

```powershell
pnpm dev
pnpm desktop:dev
```

`pnpm dev` listens on port 3000 unless `PORT` is set. `pnpm desktop:dev` opens the Vite client at `http://127.0.0.1:1420` and proxies `/api` to `http://127.0.0.1:3000`. Override that target with `LEASEOS_DEV_API` when the server is on another loopback port.

The proxy keeps the webview on the same origin as the API. Sign-in uses the existing OAuth callback and the `__Host-` nonce cookie. The shell adds `x-leaseos-contract` and `x-leaseos-client` (`windows/tauri/1.0.0` on Windows) to tRPC and to session refresh. The website does not.

## Build a Windows installer

On Windows:

```powershell
pnpm desktop:build:windows
```

That runs `tauri build --bundles nsis`. The installer is written under `src-tauri/target/release/bundle/nsis/`.

A Linux or macOS machine can type-check the crate with `cargo check` in `src-tauri`. It cannot produce the NSIS installer or run the WebView2 window. Those need the Windows toolchain above.

`VITE_LEASEOS_API_ORIGIN`, set for that build, points tRPC at an absolute origin. Leave it unset for the dev proxy. See the contract questions below before relying on it in a packaged app.

## Agent goals

The shell shows **Agent goals** at `/agent-goals`. Signed-in people also get it in the sidebar. Signed-out people get a link on the sign-in screen. The website build does not include the route.

The list is the user’s local Nexus Agents Hub (`agent-hub` in that repository), not a LeaseOS organization. On main the hub listens on `http://127.0.0.1:8787`.

This client speaks goals API version 1 from [Nexus PR 348](https://github.com/dylanmark218-dot/Nexus-eewaa-/pull/348) (`agent-hub/docs/goals-api.md` on `cursor/agent-hub-goals-client-d257`) and still works against a hub on current main.

| Call | Purpose |
|---|---|
| `GET /api/version` | `api_version` and the goal routes. Also `X-Nexus-Api-Version`. A 404 means the hub is still on main. |
| `GET /api/goals` | The list, when the version route says the hub speaks this contract. `{"goals":[…]}`. |
| `GET /api/state` | The list on current main, where `goals` is one field of the dashboard payload. Used when `/api/version` is missing, and if `/api/goals` itself is missing. |
| `POST /api/goals/{id}/pause` | Pause. Body is `{}`. Same on main and on the versioned hub. |
| `POST /api/goals/{id}/resume` | Resume a paused or blocked goal. Body is `{}`. |
| `POST /api/goals/{id}/cancel` | Cancel. Body is `{}`. |

A hub whose `api_version` is higher than 1 is still listed. The screen says so, and fields this client does not know are ignored. The token is sent only to `127.0.0.1` (a `localhost` address is rewritten to that).

The hub requires `X-Hub-Token`. Paste the token from the hub’s launch URL (`#token=…`), or set `VITE_AGENTS_HUB_TOKEN` for a build. The screen stores a pasted token in this computer’s local storage for the shell origin and sends it only to the configured loopback address. A value that is not a hub token is not stored and not sent.

The address is `VITE_AGENTS_HUB_URL`, or the field on the screen, or `http://127.0.0.1:8787`. Only `http://127.0.0.1:<port>` and `http://localhost:<port>` are accepted. A missing port means 8787.

If nothing answers, the screen stays on **Agents Hub is not running.** It does not throw, and it does not retry in a tight loop. Use **Check again**, or wait for the 15 second refresh. A hub that answers with HTTP keeps its own message (missing token, refused origin, or the hub’s error on a pause, resume, or cancel).

## Contract questions

1. **Hub CORS on main, and the allow-list in PR 348.** The hub on main allows only its own origin and rejects `Sec-Fetch-Site: cross-site`. A browser cannot read that 403 when the response has no CORS headers, so a hub that is up but refusing the shell looks the same as a hub that is stopped. PR 348 allows `http://127.0.0.1:<port>`, `http://localhost:<port>`, `tauri://localhost`, `http://tauri.localhost`, and `https://tauri.localhost`, and it accepts cross-site fetches only from those three Tauri origins. Desktop dev (`http://127.0.0.1:1420`) is covered by the loopback entry once that hub is running. A hub still on main is not.

2. **Packaged sign-in.** Dev is same-origin through the proxy, so the existing `startLogin` flow works. A packaged Windows webview is `http://tauri.localhost`. Relative `/api` then hits the webview, not LeaseOS. An absolute `VITE_LEASEOS_API_ORIGIN` is a different origin: LeaseOS sends no CORS headers, and the `__Host-` nonce cookie cannot be planted on the LeaseOS host from the webview. This shell does not add a second login.

3. **Evidence transport.** The shell mounts the HS5 runtime with `observeSession` over `session.context`. A refused anonymous call is sign-in, not a lost connection. It clears a reauth hold only after that session is confirmed, and an upgrade hold only when the desktop version changed. It does not install `capture` on the window runtime until the evidence transport exists, so Quick Capture still opens the evidence page. It does not yet call `device.enroll`, evidence upload, seal, or `sync.receivePackage`, and it does not run a sync pass that would fail queued captures for want of that binding. The store is in memory, not an encrypted device vault. A Mac still enrols as `other`; the header would be `macos/tauri/<version>`.

## What still needs a Windows machine

`cargo check` of `src-tauri` succeeds on a Linux host with the GTK and WebKit libraries installed. That checks the crate, not a window. `cargo check --target x86_64-pc-windows-msvc` compiles the Windows crates and then stops in Tauri's resource step because this machine has no `llvm-rc` (Windows uses `rc.exe` instead). No NSIS installer was produced. On Windows, still prove:

- `pnpm desktop:dev` opens the proxied LeaseOS UI and sign-in returns to the shell
- `pnpm desktop:build:windows` writes an installer that opens
- Agent goals against a hub that allows the shell’s origin, including pause, resume, and cancel
