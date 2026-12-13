# VerseWall

VerseWall is a Windows desktop app that rotates Quran verses, hadith, duas, and user-added text over wallpapers. It supports multiple displays, custom backgrounds, crop/focal-point adjustment, scheduled rotation, and optional Windows lock-screen wallpapers.

## Privacy

VerseWall stores its settings, custom text, imported images, wallpaper backups, and generated wallpapers locally. The production app does not send this information to the publisher or use advertising or analytics trackers.

- Read the [Privacy Policy](https://github.com/ahmddbilall/VerseWall/blob/main/PRIVACY.md).
- In the app: **Settings → Privacy**.

## Requirements

- Windows 10 version 1809 (build 17763) or later.
- Node.js and npm for development.
- Visual Studio C++ x64 build tools and Windows SDK to build the native wallpaper helper.

## Development

```powershell
npm ci
npm run build:helper
npm run content:demo-assets
npm run content:build
npm run dev
```

Useful checks:

```powershell
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run build
```

## Build a Microsoft Store package

The Store package identity is configured in `package.json` under `build.appx` and matches the VerseWall product reserved in Partner Center. The release builder uses `CONTENT_SET=release` by default and requires the privately maintained `content/release/` dataset.

```powershell
npm run build:helper
$env:CONTENT_SET = 'release'
npm run package:appx
Remove-Item Env:CONTENT_SET
Get-ChildItem .\dist\*.appx
```

Upload the generated AppX package from `dist` to the product's **Packages** page in Partner Center. For Store distribution, Microsoft signs the accepted package. Test the packaged app on Windows before submitting it for certification.

The release dataset is intentionally excluded from this public repository. To make a release build, provide the owner-authorized `content/release/` files locally and validate them first:

```powershell
$env:CONTENT_SET = 'release'
npm run content:validate
Remove-Item Env:CONTENT_SET
```

Only publish bundled text and images that are cleared for redistribution, with complete source and license attribution.
