# VerseWall QA & Hardening Record (M6)

## Automated Checks Verified

- Unit & integration tests (`npm test`): layout/wrapping/fit loop, WCAG contrast, cover crop math, shuffle-bag selection, scheduler fake-timer lifecycle & retries, content validation (demo & release rules), byte-for-byte SQLite seeding, helper path validation, and Zod IPC schemas.
- Render matrix (`npm run render:matrix`): 36 renders (2 demo backgrounds × short/long verse × 9 resolutions from `1366×768` to `5120×1440` and `2160×3840`), asserting safe-area containment, `<= 1%` centering, and zero clipping.
- Golden image checks (`npm run test:golden`): 3 representative cases (`1920×1080`, `3440×1440`, `1080×1920`) verified with `meanDiff = 0.0000`.
- Playwright E2E smoke test (`npm run test:e2e`): launches app, renders live preview, adds user verse, enforces built-in read-only UI, imports user background, updates timer interval, updates style slider & verifies preview re-renders, opens Screens and About pages.

## Security & Privacy Review (Section 2)

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on both Settings and RenderHost `BrowserWindow`s.
- Strict Content-Security-Policy (`default-src 'none'`, `connect-src 'none'`) in `index.html` and `render-host.html`.
- Outbound network requests blocked in `session.defaultSession.webRequest.onBeforeRequest`; `setWindowOpenHandler` denies popups; `will-navigate` blocks external navigation.
- Preload `src/preload/index.ts` exposes only the 18 channels specified in Section 12.
- All IPC handlers validate inputs with Zod; `background:import` uses native `dialog.showOpenDialog` in main with a 100 MP decode guard; `helperClient` validates wallpaper paths strictly inside `userData/rendered` or `userData/original` and invokes `wallpaper-helper.exe` via `execFile` (no shell).

## Performance & Idle Memory Measurements (Section 7.5)

Measured on Windows 11 (`10.0.26300.0`, x64, 3840×2160 display):

- **4K (`3840×2160`) render + PNG encode latency**: `852 ms – 912 ms` across demo backgrounds and short/long verses (below the `1500 ms` target).
- **Idle tray memory** (after initial rotation completes, `RenderHost` is destroyed, and Settings window is closed — `0` renderer processes alive):
  - Main (`Browser`): `167,916 KB` working set (`116,268 KB` private)
  - `GPU`: `155,900 KB` working set
  - `Utility`: `53,088 KB` working set
  - Total working set across Electron processes: `368.1 MB` (`0` active `Renderer`/`Tab` processes).

## Manual QA Checklist (Real Machine Verification)

Tested on Windows 11 (`10.0.26300.0`, single 3840×2160 monitor at 225% DPI):

- [x] Single monitor rotation & original wallpaper capture/restore
- [x] High-DPI physical pixel detection (`3840×2160` physical vs `1707×960` logical)
- [ ] Dual monitor & mixed DPI (100% + 150%)
- [ ] Monitor hot-plug, resolution change, portrait rotation
- [ ] Windows 10 verification
- [ ] Virtual desktops (2+ desktops on Windows 10 and 11)
- [ ] Sleep/resume, lock/unlock, reboot with Start with Windows
- [ ] Elevated WACK (`appcert.exe`) and clean-machine MSIX install (M8)
