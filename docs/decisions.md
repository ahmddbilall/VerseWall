# VerseWall Architecture & Spike Decisions (M0)

Recorded against **Windows 11 (`10.0.26300.0`, x64)** on **2026-12-13**.

---

## Spike 1: Native Wallpaper Helper (`IDesktopWallpaper`)

- **Implementation choice**: C++ (`native/wallpaper-helper/wallpaper-helper.cpp`) compiled with MSVC (`cl.exe`) and Windows SDK (`mt.exe`), linking `ole32.lib`, `user32.lib`, `shell32.lib`, with an embedded `PerMonitorV2` DPI awareness manifest (`wallpaper-helper.manifest`) plus `SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)`. Zero external runtime dependencies (~100 KB binary).
- **Verified on real machine**:
  - Single-monitor workstation (`DISPLAY#SHP1476`, 225% DPI scaling): DPI-unaware Windows APIs reported `1707×960`, whereas `wallpaper-helper.exe list` returned true physical pixels `3840×2160`, the device path ID, and the current wallpaper path.
  - `wallpaper-helper.exe set --monitor <ID> --file <PNG>` returned `{"ok":true}`, updated `IDesktopWallpaper::GetWallpaper`, and restored the original wallpaper cleanly.
- **Section 7.5 VERIFY (PNG vs JPEG recompression)**:
  - Verified that after setting a `3840×2160` PNG via `IDesktopWallpaper::SetWallpaper`, Windows Explorer still writes `%APPDATA%\Microsoft\Windows\Themes\TranscodedWallpaper` (`FF D8 FF E0` JPEG header). Outputting lossless **PNG** from our renderer avoids double JPEG generational compression loss.
- **Pending hardware checks (M5/M6)**:
  - Multi-monitor machine test: set distinct wallpapers on 2+ monitors simultaneously, and verify `GetMonitorRECT` physical pixels on a mixed-DPI setup (e.g. 100% + 150%).

---

## Spike 2: Virtual Desktops

- See [virtual-desktops.md](./virtual-desktops.md).
- **Observed**: Windows 11 stores per-virtual-desktop wallpaper paths under `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops\Desktops\{GUID}\Wallpaper`.
- **Decision**: Use only the documented `IDesktopWallpaper` COM interface; do not call undocumented virtual desktop COM APIs. Document the behavior honestly in the Help page.
- **Pending manual checks (M6)**: Test with 2+ active virtual desktops on Windows 11 (with and without per-desktop backgrounds set in Windows Settings) and on Windows 10.

---

## Spike 3: MSIX / AppX Packaging

- **Toolchain choice**: `electron-builder` (`appx` target) using custom manifest [packaging/appxmanifest.xml](../packaging/appxmanifest.xml) (`MinVersion="10.0.17763.0"`, `rescap:Capability Name="runFullTrust"`, `desktop:StartupTask TaskId="VerseWallStartup"`).
- **Verified build**:
  - `electron-builder --win appx` produced `dist/VerseWall 0.1.0.appx` cleanly using local Windows SDK `10.0.26100.0` (`makeappx.exe`, `makepri.exe`, `signtool.exe`).
  - Unpacking the `.appx` with `makeappx.exe unpack` confirmed `AppxManifest.xml`, `app/resources/wallpaper-helper.exe`, `assets/fonts/`, `better-sqlite3` (`win32-x64.node`), and `sharp` (`@img/sharp-win32-x64`) are all bundled correctly.
- **VERIFY outcomes & gaps**:
  - **Install / WACK**: Installing an unsigned/test-signed `.appx` on Windows requires either Developer Mode or trusting a self-signed test certificate in `LocalMachine\TrustedPeople`, and `appcert.exe` (Windows App Certification Kit) requires Administrator elevation. Both clean-machine install (Windows 10 & 11) and WACK verification are deferred to elevated/Store-prep testing in M6/M8.
  - **`runFullTrust` capability**: Required for `Windows.FullTrustApplication` (Electron + native `wallpaper-helper.exe` COM call); justify in Partner Center submission.
  - **Startup inside MSIX**: Electron's `app.setLoginItemSettings` targets standard Win32 registry Run keys, whereas Store MSIX packages declare `desktop:StartupTask` (`TaskId="VerseWallStartup"`). Inside MSIX (`process.windowsStore`), startup toggle behavior should use Windows `StartupTask` APIs or inform the user via Windows Startup Apps settings (verify during M4/M6 packaged install test).

---

## Spike 4: Arabic Shaping & Electron Stack

- **Database driver (`better-sqlite3` v13.2.0)**: Verified N-API prebuild (`win32-x64.node`) loads and queries SQLite inside Electron v45.7.0 without requiring `node-gyp` native compilation.
- **Font loading & Arabic shaping**:
  - Downloaded candidate OFL fonts into [assets/fonts/](../assets/fonts/): `AmiriQuran-Regular.ttf`, `ScheherazadeNew-Regular.ttf`, and `PlusJakartaSans-Variable.ttf` (with their `OFL.txt` license files). Using un-subsetted `.ttf` files avoids Unicode-range splitting that can break Arabic contextual joining.
  - Rendered Arabic demo text with full tashkeel/harakat via `FontFace` + `OffscreenCanvas` inside a sandboxed hidden `BrowserWindow` (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).
  - Visual inspection of `test-results/spike4-arabic.png` confirmed crisp RTL shaping, proper contextual letter joining, and accurate diacritic placement for both `AmiriQuran` and `ScheherazadeNew`.
- **Render performance**:
  - `1920×1080` (cold first render): `664.4 ms`
  - `3840×2160` (warm render + PNG encode): `403.2 ms` (well below the 1500 ms target).
- **Font choice (Section 16)**: Selected **Scheherazade New** (`ScheherazadeNew-Regular.ttf`, OFL) + **Plus Jakarta Sans** (`PlusJakartaSans-Variable.ttf`, OFL) per owner confirmation. Full Quranic mark glyph coverage check is verified in M7.
