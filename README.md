# Kinesis

Kinesis is a modern, cross-platform modular browser architected on Electron's **`BaseWindow` + `WebContentsView` IPC model**, React 19, TypeScript, Vite, and Tailwind CSS v4.

## Architecture

Kinesis enforces strict process and security separation between the browser shell UI and the system core:

```
src/
├── shared/          # Pure TS IPC contract, schemas, URL parser & defaults (zero DOM/Node deps)
├── core/            # Electron main process core (zero React/UI imports)
│   ├── window/      # BaseWindow + shellView + tab/DevTools WebContentsView z-order & bounds engine
│   ├── tabs/        # Tab lifecycle, reorder, pin, mute, zoom, find-in-page, docked DevTools
│   ├── workspaces/  # Native session.fromPartition('persist:kinesis-ws-<id>') isolation
│   ├── storage/     # Atomic temp-file-rename JSON persistence (zero native C++ addons)
│   ├── privacy/     # webRequest ad/tracker/telemetry blocker + anti-fingerprinting shield
│   ├── plugins/     # Manifest-validated themes, CSS/script hooks & Command Palette actions
│   ├── downloads/   # Per-session download tracking
│   └── ipc/         # Sender-verified ipcMain handlers + typed state-patch event bus
├── preload/
│   ├── shell.ts     # Context-isolated window.kinesis proxy (no raw ipcRenderer exposed)
│   └── tab.ts       # Minimal sandboxed tab preload for pre-script fingerprint protection
└── renderer/        # React + TypeScript + Tailwind UI (never imports electron or fs)
```

### Security Model
- `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` on **both** the shell UI and every tab `WebContentsView`.
- Every privileged `ipcMain.handle` rejects senders other than the trusted shell `WebContentsView`.
- Untrusted tab preloads expose zero globals to web content.
- Internal routes (`kinesis://newtab`, `bookmarks`, `history`, `plugins`, `privacy`, `settings`) detach the web `WebContentsView` cleanly.
- Omnibox input rejects unsafe schemes (`javascript:`, `data:`, `file:`, `vbscript:`).

## Key Capabilities
1. **Frameless Navigation & Layout**: Custom-drawn title bar (macOS traffic lights inset, custom min/max/close on Windows/Linux), horizontal & vertical sidebar tab layouts (`⌘⇧S` / `Ctrl+Shift+S`), drag-and-drop tab reorder, pinned tabs, omnibox with live URL/search/bang (`!gh`, `!g`, `!ddg`, `!brave`, `!kagi`), history/bookmark/tab autocomplete, find-in-page, and persistent storage.
2. **Native Workspace Isolation**: Dedicated `persist:kinesis-ws-<id>` partitions separating cookies, caches, IndexedDB, localStorage, and service workers across contexts.
3. **Built-In Ad, Tracker & Fingerprint Blocker**: Compiled O(domain-labels) host filter + path rules + EasyList-style custom rules (`||domain^`, `@@||allow^`), tracking query param stripping (`utm_*`, `fbclid`, `gclid`), third-party cookie stripping, HTTP→HTTPS upgrades, DNT/GPC headers, and deterministic per-origin Canvas 2D / WebGL / AudioContext anti-fingerprinting noise.
4. **Developer & Community Hub**: Validated JSON/folder plugin manifests with `onBeforeNavigate`, `onPageLoad`, `onTabSwitch`, `onRequestFilter`, `onThemeApply`, and `onCommandPalette` hooks; integrated Kinesis Dev Console (console logs, JS eval, blocked request feed, plugin hook trace); docked bottom/right/detached Chromium DevTools via `setDevToolsWebContents`; and a `⌘K` / `Ctrl+K` Command Palette.

## Commands

```bash
npm install            # Install dependencies
npm run dev            # Build Electron core + start Vite & Electron dev shell
npm run typecheck      # Strict tsc checks (tsconfig.node.json + tsconfig.web.json)
npm test               # Run core unit & integration test suite (node:test)
npm run build          # Generate PNG icons, build Vite renderer & esbuild Electron bundles
npm run dist:dir       # Package unpacked app bundle for host OS/arch
npm run dist:mac       # Build macOS DMG + ZIP (arm64 + x64)
npm run dist:win       # Build Windows NSIS + Portable (x64 + arm64)
npm run dist:linux     # Build Linux AppImage + deb (x64 + arm64)
npm run dist:all       # Multi-platform x64/arm64 build configuration
```

CI matrix packaging for all 6 platform/architecture combinations lives in `.github/workflows/release.yml`. SHLOK
