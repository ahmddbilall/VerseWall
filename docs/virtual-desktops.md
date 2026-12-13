# Virtual Desktops Behavior (Spike 2)

## Machine & OS Tested

- OS: Windows 11 (`Microsoft Windows NT 10.0.26300.0`, x64)
- Helper: `native/wallpaper-helper/bin/wallpaper-helper.exe` (`IDesktopWallpaper::SetWallpaper`)

## Observations

1. **Registry Inspection on Windows 11 (`10.0.26300.0`)**:
   - Windows 11 maintains per-virtual-desktop wallpaper state under:
     `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops\Desktops\{GUID}\Wallpaper`
   - When `IDesktopWallpaper::SetWallpaper(monitorId, filePath)` is called on a single-desktop session, Windows updates the current desktop's `Wallpaper` value and switches the visible desktop immediately.
2. **Multi-desktop Behavior (Windows 11 21H2+ and Windows 10)**:
   - Microsoft's `IDesktopWallpaper` documentation does not specify virtual desktop scope and does not expose virtual desktop wallpaper parameters.
   - **Pending Manual Verification (2+ Virtual Desktops)**:
     - On a machine with 2+ virtual desktops (especially if a per-desktop wallpaper was previously chosen in Windows Personalization Settings), verify:
       1. Whether `IDesktopWallpaper::SetWallpaper` updates only the active virtual desktop or all virtual desktops.
       2. Whether switching to Desktop 2 and back to Desktop 1 preserves the VerseWall wallpaper or reverts to Windows' per-desktop cache.
     - Verify the same on **Windows 10** (where virtual desktops share a single wallpaper in standard builds).

## Design Rule Applied

- Keep using the documented `IDesktopWallpaper` COM interface via `wallpaper-helper.exe`.
- Do **not** call undocumented virtual desktop COM interfaces (`IVirtualDesktopManagerInternal`, etc.).
- Include an honest note in the General -> Help section of the UI explaining that on Windows 11 systems with per-desktop wallpapers configured, VerseWall updates the active desktop using Windows' standard wallpaper API.
