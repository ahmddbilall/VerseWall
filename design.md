# DESIGN.md: Verse Wallpaper for Windows

Design system and visual specification for a Windows 10/11 desktop app (Electron, JS/TS) that renders an Arabic verse with its English translation onto a photograph and sets it as the real Windows wallpaper. Distributed free on the Microsoft Store.

`{App name}` is a placeholder used throughout. Replace it once the product name is final.

This document has two audiences:

1. **The app interface**: the window the user opens to choose verses, backgrounds, screens and timing. It has a light theme and a dark theme.
2. **The wallpaper itself**: the rendered image on the desktop. It is the product. It has its own rules and does **not** change with the app theme.

---

## 1. Design intent

### 1.1 Who it is for

A Muslim user, usually on a laptop or desktop at work or study, who wants the desktop to carry a verse, hadith or dua they can read at a glance and return to many times a day. They want it to feel respectful and calm, and they will leave it running for months.

### 1.2 Primary job

Put a correctly written, legible, beautiful piece of text on every screen, and change it on a schedule without the user thinking about it.

### 1.3 Character

**Classic, modern, elegant.**

- *Classic*: serif display type, a strict centered axis, geometric ornament drawn from Islamic tilework, restrained color.
- *Modern*: a clean Windows 11–native interface, generous space, soft surfaces, precise alignment, real light and dark themes.
- *Elegant*: very few elements per screen, one signature ornament, nothing decorative that is not carrying meaning.

### 1.4 Principles

1. **The text is sacred; the design serves it.** Arabic is never altered, clipped, restyled with effects, or set over an image that makes it hard to read. Diacritics (tashkeel) are always preserved and always visible.
2. **One memorable thing.** The wallpaper composition, the *verse plate*, is where the design spends its boldness. The app interface around it stays quiet.
3. **Quiet interface, loud preview.** The preview of the real wallpaper is the largest, most colorful object in every screen. Controls stay neutral.
4. **Centered, always.** Wallpaper text is centered on both axes of its block. The interface uses left-aligned content with a fixed left navigation.
5. **Native, not generic.** It should feel at home on Windows 11: rounded 8px controls, Mica backdrop where supported, Segoe-like density, system accent never overriding the brand accent.
6. **Calm motion.** One orchestrated moment (the wallpaper crossfade). Everything else responds to a user action and is short.

### 1.5 What this design deliberately avoids

- Cream background with terracotta accent, or near-black with a neon accent.
- Green-and-gold "Islamic app" clichés, crescent-and-star clip art, mosque silhouettes in the UI chrome.
- Identical rounded cards with the same grey shadow everywhere.
- All-caps tracked labels, numbered markers on non-sequential content, monospace micro-labels, arrows appended to button text.
- Single-word color or italic accents in headlines.
- Glow, outline, or shadow effects on Arabic letters.

---

## 2. Brand: Lapis and Brass

The palette comes from Iznik tile work: deep lapis blue, glazed turquoise, and fired-brass lines on a pale ground.

| Role | Light theme ("Alabaster") | Dark theme ("Night Lapis") |
|---|---|---|
| Ground | Cool stone `#F2F3F0` | Deep lapis `#0C1220` |
| Ink | Lapis ink `#19213A` | Pale moonlight `#EDEFF5` |
| Accent | Tile turquoise `#0F6E76` | Lit turquoise `#5CC4C8` |
| Ornament | Brass `#8C6A1F` | Pale brass `#D6B66E` |

Brass is for ornament, hairline rules and the app mark. It is not used for body text or large fills.

### 2.1 The signature ornament: khatam divider

An eight-pointed star (two overlapping squares, one rotated 45°) flanked by two hairlines. It separates Arabic from translation on the wallpaper, and it is reused (smaller, single color) in the app mark, empty states and loading state. It is the only ornament in the system.

```svg
<!-- Khatam star. viewBox is centered on 0,0. Color comes from currentColor. -->
<svg viewBox="-50 -50 100 100" width="24" height="24" aria-hidden="true">
  <g fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="miter">
    <rect x="-30" y="-30" width="60" height="60"/>
    <rect x="-30" y="-30" width="60" height="60" transform="rotate(45)"/>
  </g>
</svg>
```

Divider construction (wallpaper): `hairline — star — hairline`, hairlines each 14u long (see §8 for `u`), stroke `max(1 device px, 0.1u)`, star 3.0u wide, gap 1.6u between star and each hairline. Color is the wallpaper text color at 55% opacity. The star is at 85%.

### 2.2 App mark

A rounded-square tile in Night Lapis (`#0C1220`) holding a brass (`#D6B66E`) khatam outline with a turquoise (`#5CC4C8`) filled center octagon. No lettering inside the mark. The same artwork is used for the taskbar icon, tray icon (single-color variant), and Store logos. See §14 for sizes.

---

## 3. Color tokens

All colors are exposed as CSS custom properties on `:root`. Theme is selected by `data-theme="light" | "dark"` on `<html>`. Components must reference tokens only, never raw hex.

```css
:root,
:root[data-theme="light"] {
  color-scheme: light;

  /* Surfaces */
  --bg:               #F2F3F0;  /* app canvas */
  --surface:          #FBFBF9;  /* panels, nav rail */
  --surface-raised:   #FFFFFF;  /* cards, menus, dialogs */
  --surface-sunken:   #E8EAE5;  /* inputs, wells, segmented track */
  --overlay-scrim:    rgb(12 18 32 / 0.40);

  /* Lines */
  --border:           #D5D8D0;
  --border-strong:    #B7BCB1;

  /* Text */
  --text:             #19213A;  /* 14.2:1 on --bg */
  --text-muted:       #4D556B;  /*  6.6:1 on --bg */
  --text-subtle:      #626A80;  /*  4.8:1 on --bg, use for 13px+ only */
  --text-disabled:    #9AA0AF;

  /* Accent */
  --accent:           #0F6E76;  /*  6.0:1 on white */
  --accent-hover:     #0B5960;
  --accent-pressed:   #084650;
  --accent-soft:      #D8ECEC;  /* selected rows, tinted fills */
  --on-accent:        #FFFFFF;

  /* Ornament */
  --brass:            #8C6A1F;  /*  5.0:1 on white */
  --brass-soft:       #EFE6CF;

  /* Status */
  --success:          #2F6B4F;
  --warning:          #9A5B00;
  --danger:           #A63A3A;
  --danger-soft:      #F5DEDE;

  /* Focus */
  --focus-ring:       #0F6E76;

  /* Elevation */
  --shadow-1: 0 1px 2px rgb(25 33 58 / 0.06), 0 1px 1px rgb(25 33 58 / 0.04);
  --shadow-2: 0 4px 12px rgb(25 33 58 / 0.10), 0 1px 3px rgb(25 33 58 / 0.06);
  --shadow-3: 0 16px 40px rgb(25 33 58 / 0.18), 0 2px 8px rgb(25 33 58 / 0.08);
  --plate-edge: inset 0 0 0 1px rgb(25 33 58 / 0.12);
}

:root[data-theme="dark"] {
  color-scheme: dark;

  --bg:               #0C1220;
  --surface:          #121A2C;
  --surface-raised:   #19233A;
  --surface-sunken:   #090E1A;
  --overlay-scrim:    rgb(2 5 12 / 0.60);

  --border:           #263250;
  --border-strong:    #3A4A72;

  --text:             #EDEFF5;  /* 15.5:1 on --bg */
  --text-muted:       #A4ADC4;  /*  8.3:1 on --bg */
  --text-subtle:      #7F89A5;  /*  5.3:1 on --bg */
  --text-disabled:    #52607F;

  --accent:           #5CC4C8;  /*  9.0:1 on --bg */
  --accent-hover:     #7AD3D6;
  --accent-pressed:   #46AEB2;
  --accent-soft:      #123A44;
  --on-accent:        #07202A;

  --brass:            #D6B66E;
  --brass-soft:       #2A2414;

  --success:          #6FC39A;
  --warning:          #E0A94A;
  --danger:           #EE8A8A;
  --danger-soft:      #3A1C24;

  --focus-ring:       #7AD3D6;

  /* Dark mode uses lighter surfaces and borders instead of heavy shadows */
  --shadow-1: 0 1px 2px rgb(0 0 0 / 0.40);
  --shadow-2: 0 6px 16px rgb(0 0 0 / 0.45);
  --shadow-3: 0 20px 48px rgb(0 0 0 / 0.60);
  --plate-edge: inset 0 0 0 1px rgb(255 255 255 / 0.10);
}
```

### 3.1 Theme behavior

- Setting offers **Use system setting** (default), **Light**, **Dark**.
- Follow the OS through Electron `nativeTheme.shouldUseDarkColors`; set `nativeTheme.themeSource` when the user overrides.
- Switching themes crossfades `background-color`, `color` and `border-color` over 160ms. Disabled when reduced motion is on.
- The wallpaper preview and all backgrounds are never tinted by the theme.
- On Windows 11, use `backgroundMaterial: 'mica'` for the window and make `--bg` semi-transparent only on the navigation rail. On Windows 10 or when transparency is off, use solid `--bg`. Content panels are always solid.
- In Windows High Contrast (`forced-colors: active`) drop all custom colors, keep system colors, and keep focus outlines (see §12).

### 3.2 Color usage rules

- Accent is for the primary action in a view, the selected nav item, active toggles, sliders, and focus. One primary button per view.
- Selected states use `--accent-soft` fill plus a 2px `--accent` indicator bar on the leading edge (lists, nav) or 2px outline (thumbnails). Color is never the only signal; selection also adds a check icon on thumbnails.
- Status colors appear only in toasts, inline validation and the contrast readout.

---

## 4. Typography

All fonts are open-licensed (SIL OFL) and **bundled with the app** (WOFF2). The app must work fully offline and must not load fonts from the network.

| Role | Family | Weights | Notes |
|---|---|---|---|
| Interface | **Hanken Grotesk** | 400, 500, 600 | Fallback: `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif` |
| Titles, English translation | **Newsreader** (variable, optical size) | 400, 500, italic 400 | Fallback: `"Georgia", "Times New Roman", serif` |
| Quran Arabic | **Amiri Quran** | 400 | Complete tashkeel and Quranic marks. Fallback: `"Amiri", "Scheherazade New"` |
| Hadith and dua Arabic | **Amiri** | 400, 700 | Fallback: `"Scheherazade New", "Noto Naskh Arabic", "Traditional Arabic", serif` |

Two families do the Latin work, with clearly different jobs: Newsreader speaks (titles, translations), Hanken Grotesk operates (controls, labels, settings).

### 4.1 Interface type scale (at 100% display scaling)

| Token | Size / line | Family, weight | Use |
|---|---|---|---|
| `--t-display` | 32 / 38 | Newsreader 500, tracking -0.01em | Page title on Now |
| `--t-title` | 24 / 30 | Newsreader 500 | Page titles elsewhere, dialog titles |
| `--t-heading` | 18 / 24 | Newsreader 500 | Section headings |
| `--t-body-lg` | 16 / 24 | Hanken 400 | Verse text in library rows (translation) |
| `--t-body` | 14 / 20 | Hanken 400 / 500 | Default controls and body |
| `--t-body-sm` | 13 / 18 | Hanken 400 / 500 | Secondary text, helper text |
| `--t-caption` | 12 / 16 | Hanken 400 / 500 | Timestamps, badges. Never below 12 |
| `--t-arabic-ui` | 24 / 44 | Amiri / Amiri Quran 400 | Arabic shown in the app (list rows, editor) |

Rules:

- Sentence case everywhere. No all-caps labels.
- Letter-spacing 0 for body; 0.01em for 12px text only.
- Line length 45 to 75 characters. Settings descriptions max width 56ch.
- Numerals in Latin text use tabular figures (`font-variant-numeric: tabular-nums`) in timers and resolutions.
- Never use bold for emphasis inside translations; use italic.

### 4.2 Arabic text rules (apply everywhere Arabic appears)

```css
.arabic {
  direction: rtl;
  unicode-bidi: plaintext;
  font-kerning: normal;
  font-feature-settings: "liga" 1, "calt" 1, "kern" 1, "mark" 1, "mkmk" 1;
  text-rendering: geometricPrecision;
  font-variant-ligatures: common-ligatures contextual;
  letter-spacing: 0;          /* never track Arabic */
  word-spacing: 0.04em;
  line-height: 2.0;           /* room for stacked diacritics; never below 1.8 */
  text-align: center;         /* wallpaper and previews; start-aligned in editors */
  overflow-wrap: normal;      /* never break inside a word */
  hyphens: none;
}
```

- Always set `lang="ar"` on Arabic elements.
- Never apply `text-shadow` with blur larger than 0.2u to Arabic on the wallpaper, no strokes, no gradients, no opacity below 0.95.
- Never `text-transform`, never `font-synthesis` (no faux bold/italic).
- Render in Chromium (the same engine as the app) so shaping and mark positioning are identical in preview and output.
- Store and display the text **exactly** as supplied. No normalization that removes marks.
- A verse can be shown as an excerpt only if its reference says so (for example `Al-Baqarah 2:286 (excerpt)`).

---

## 5. Space, shape, elevation

### 5.1 Spacing

4px base unit. Tokens: `--s-1` 4, `--s-2` 8, `--s-3` 12, `--s-4` 16, `--s-5` 20, `--s-6` 24, `--s-8` 32, `--s-10` 40, `--s-12` 48, `--s-16` 64.

- Inside controls: 8 to 12.
- Between related controls: 8 to 12. Between groups: 24. Between sections: 40.
- Page padding: 32 left/right, 28 top, 40 bottom.

### 5.2 Radius (intentionally varied by role)

| Token | Value | Used for |
|---|---|---|
| `--r-plate` | 6px | The wallpaper preview. Tighter than everything else so it reads as a mounted print |
| `--r-control` | 8px | Buttons, inputs, selects, list rows |
| `--r-card` | 12px | Grouped settings panels, thumbnails |
| `--r-dialog` | 16px | Dialogs, menus, toasts |
| `--r-full` | 999px | Toggles, chips, segmented thumb |

### 5.3 Elevation

- Light: `--shadow-1` panels at rest, `--shadow-2` menus and popovers, `--shadow-3` dialogs.
- Dark: rely on surface steps (`--surface` → `--surface-raised`) plus `--border`; shadows are secondary.
- Preview plate always uses `--plate-edge` plus `--shadow-2`.

### 5.4 Iconography

Fluent System Icons (MIT), regular style, 20px grid, 1.5px stroke, `currentColor`. Filled variants only for the selected nav item. Do not mix other icon sets. No emoji in the UI.

Icons used: `home`/`image` (Now), `book` (Verses), `image-multiple` (Backgrounds), `desktop` (Screens), `settings`, `arrow-sync` (Next), `pause`, `play`, `add`, `delete`, `edit`, `checkmark`, `color`, `folder-open`, `warning`.

---

## 6. Application shell

### 6.1 Window

- Default 1100 × 720. Minimum 880 × 600. Remembers size and position.
- Custom title bar using Electron `titleBarStyle: 'hidden'` with `titleBarOverlay` set to the active theme (`color: var(--bg)`, `symbolColor: var(--text)`). Height 40.
- Title bar content: app mark (16px) and `{App name}` in Hanken 500 13px, left. Drag region everywhere else.
- Closing the window with the X sends the app to the tray when "Keep running in the tray" is on (default on), so rotation continues.

### 6.2 Navigation

A fixed left rail, 220px wide at ≥ 960px, collapsing to a 64px icon rail below 960px (labels become tooltips).

```
Now
Verses
Backgrounds
Screens
─────────
Settings   (pinned to bottom)
```

- Item height 40, radius 8, icon 20, label 14/500.
- Selected: `--accent-soft` fill, 3px `--accent` bar inside the leading edge (radius 2), filled icon, label `--text`.
- Hover: `--surface-sunken`. Pressed: one step darker.
- Rail background `--surface`, right border `--border`.

### 6.3 Content area

Max content width 1040px, left-aligned in the area, so the layout does not stretch awkwardly on large windows. Page title uses `--t-display` on Now and `--t-title` elsewhere, with one line of body-sm helper text beneath when it adds meaning.

---

## 7. Screens

### 7.1 Now

The home screen. The preview plate is the hero.

```
┌──────────────┬───────────────────────────────────────────────────────┐
│ ◈ {App name}                                          ─   ▢   ✕     │
├──────────────┼───────────────────────────────────────────────────────┤
│  ▌ Now       │  Now showing                         [ Screen 1  ▾ ]  │
│    Verses    │                                                       │
│    Backgrounds│ ┌───────────────────────────────────────────────┐    │
│    Screens   │  │                                               │    │
│              │  │         (live wallpaper preview, 16:9)        │    │
│              │  │                                               │    │
│              │  └───────────────────────────────────────────────┘    │
│              │  Al-Baqarah 2:286                                     │
│              │  Next change in 24 min                                │
│              │                                                       │
│              │  [ Set as wallpaper ]  [ Next ]  [ Pause rotation ]   │
│  Settings    │                                                       │
└──────────────┴───────────────────────────────────────────────────────┘
```

- Preview plate: full content width up to 1040px, aspect ratio follows the selected screen, `--r-plate`, `--plate-edge`, `--shadow-2`.
- Below the plate: reference in `--t-heading` (Newsreader), countdown in `--t-body-sm` `--text-muted`.
- Actions: **Set as wallpaper** is the one primary button (accent fill). **Next** and **Pause rotation** are secondary. Choosing a different verse or background from their pages updates the preview instantly but only applies to the desktop on **Set as wallpaper**.
- When **Screens** is set to "Different wallpaper on each screen", the screen selector at the top right lists each monitor by name; the preview follows the selection.

### 7.2 Verses

A library of built-in and user-added verses, hadith and duas.

```
│  Verses                                         [ + Add verse ]       │
│  [ All ] [ Quran ] [ Hadith ] [ Dua ]       🔍 Search                 │
│                                                                       │
│  ☑  إِنَّ مَعَ ٱلْعُسْرِ يُسْرًا                                       │
│     Indeed, with hardship comes ease.                                 │
│     Ash-Sharh 94:6                                  Quran             │
│  ─────────────────────────────────────────────────────────────────── │
│  ☑  ...                                                               │
```

- Filter is a segmented control (All, Quran, Hadith, Dua).
- Each row: checkbox (include in rotation), Arabic (`--t-arabic-ui`, right-aligned within its column, `dir="rtl"`), translation (`--t-body-lg`, left-aligned), reference (`--t-body-sm`, `--text-muted`), type badge on the far right.
- Rows are 88px minimum, separated by `--border` hairlines (not individual cards). Hover shows edit and delete icon buttons.
- Built-in items show a small lock icon; they can be excluded from rotation but not edited or deleted. User items can be edited and deleted.
- Selecting a row sets the Now preview to that verse.
- **Add verse** opens a side sheet (not a modal), 440px wide, with fields: Type, Arabic text (RTL, `--t-arabic-ui`, multiline), English translation, Reference. Live preview plate at the top of the sheet updates as the user types. Validation described in §10.

### 7.3 Backgrounds

A grid of thumbnails.

```
│  Backgrounds                          [ + Add image ]  [ Open folder ]│
│  ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐                         │
│  │  ✓     │ │        │ │        │ │        │   16:9 thumbnails,     │
│  └────────┘ └────────┘ └────────┘ └────────┘   180px min column     │
│  Name or credit under each                                            │
```

- Thumbnails 16:9, `--r-card`, a 2px `--accent` outline plus check badge when selected for rotation.
- Hover shows a quick "Preview with this verse" button; right-click offers Remove (user images only), Reveal in folder.
- Built-in images show a credit line on hover and in the details panel (CC0, source, author when known).
- **Add image** accepts JPG, PNG, WebP; drag-and-drop onto the page also works (drop zone with dashed `--border-strong` outline and the message "Drop images to add them").
- Details panel (right sheet) per image: preview, focal point picker (draggable dot on the image, used when cropping to other aspect ratios), "Text color" override (Auto / Light / Dark / Custom), Remove.

### 7.4 Screens

Handles multiple monitors.

```
│  Screens                                                              │
│                                                                       │
│          ┌──────────┐┌────────────────────┐                           │
│          │    2     ││         1          │      visual layout of     │
│          └──────────┘└────────────────────┘      monitors, scaled     │
│                                                                       │
│  ( ) Same wallpaper on every screen                                   │
│  ( ) Different wallpaper on each screen                               │
│                                                                       │
│  Screen 1 · 2560 × 1440 · Primary                                     │
│  Verse:      [ Random from my list  ▾ ]                               │
│  Background: [ Random from my list  ▾ ]                               │
```

- The layout diagram mirrors the real arrangement and relative sizes from Windows. Each monitor is a rounded rectangle (`--r-card`) filled with a mini render of its current wallpaper, labeled with its number. The selected monitor has a 2px `--accent` outline. Click selects.
- Default is **Same wallpaper on every screen** (per-monitor overrides appear when "Different wallpaper on each screen" is chosen).
- Each monitor's render uses its own native pixel size and aspect ratio, including portrait and ultrawide.
- Virtual desktops: the wallpaper set by the app applies across all virtual desktops. Helper text: "Windows uses the same wallpaper on every virtual desktop."

### 7.5 Settings

A single scrolling page with grouped panels (`--surface`, `--r-card`, `--border`), 24px between groups. Each group has a `--t-heading` title.

| Group | Controls |
|---|---|
| Appearance | Theme: Use system setting / Light / Dark (segmented) |
| Rotation | Change every: 5 min, 15 min, **30 min (default)**, 1 hour, 3 hours, Daily, Custom. Order: Shuffle / In order. Pause when on battery saver (toggle) |
| Wallpaper text | Layout: Classic / Minimal / Framed (see §8.5). Text color: preset swatches and Custom. Text size: Smaller / Default / Larger (slider, 5 steps). Text clarity: Auto / Custom slider (scrim strength). Show reference: toggle. Show translation: toggle |
| Startup | Start with Windows (toggle). Keep running in the tray (toggle) |
| Your data | Export my verses and images. Import. Reset to built-in content |
| About | Version, content sources, image credits, licenses, privacy statement |

Setting rows: label left (14/500), helper text beneath (13 `--text-muted`), control right, vertically centered, 56px min height, hairline separators.

### 7.6 Tray menu

Next wallpaper · Pause rotation / Resume rotation · Open {App name} · Quit. Uses the native Windows menu with the single-color app mark as the tray icon (`currentColor` variant for light and dark taskbars).

### 7.7 First launch

No separate onboarding. First launch opens **Now** with a built-in verse and background previewed and the **Set as wallpaper** button pulsing once (the single non-user-triggered attention cue in the app, one 600ms ring, then static). Helper text beneath the preview: "This is how your wallpaper will look. Choose Set as wallpaper to apply it."

---

## 8. The wallpaper: the verse plate

This is the core design. It is composed in a Chromium offscreen render and exported at each screen's physical pixel size.

### 8.1 Unit system

Everything is sized in `u`, where `u = min(width, height) / 100` of the target screen. Sizes then stay proportional on any resolution, aspect ratio or DPI scale.

Example at 1920 × 1080: `u = 10.8 px`. At 3840 × 2160: `u = 21.6 px`. At 3440 × 1440: `u = 14.4 px`.

### 8.2 Composition (all layouts)

```
                    ┌─────────────────────────────────────┐
  top margin 8%     │                                     │
                    │                                     │
                    │       (Arabic, centered, RTL)       │
                    │        up to 5 lines at fit         │
                    │                                     │
                    │        ───────  ✦  ───────          │  ← khatam divider
                    │                                     │
                    │     English translation, centered   │
                    │                                     │
                    │           Reference line            │
                    │                                     │
  bottom margin 10% │  (taskbar and breathing room)       │
                    └─────────────────────────────────────┘
```

- The text block is centered horizontally. Vertically, its center sits at **46%** of screen height (slightly above true center, which looks centered to the eye and keeps clear of the taskbar).
- Safe margins: 8% top, 10% bottom, 6% left and right. Desktop icons sit on the left; the block is centered and never extends into the leftmost 12% on landscape screens.
- Block max width: landscape `min(64% of width, 120u)`. Portrait `84% of width`. Ultrawide therefore never produces extremely long lines.
- Text alignment inside the block: **centered**, always.

### 8.3 Typography on the wallpaper

| Element | Family | Size | Line height | Color |
|---|---|---|---|---|
| Arabic (Quran) | Amiri Quran 400 | start at **5.6u**, fit range 2.8u to 6.4u | 2.0 | text color, 100% |
| Arabic (hadith, dua) | Amiri 400 | same as above | 2.0 | text color, 100% |
| Translation | Newsreader 400, optical size auto | `0.42 × Arabic size`, clamped 1.9u to 2.9u | 1.5 | text color, 92% |
| Reference | Hanken Grotesk 500 | 1.7u, tracking 0.03em | 1.4 | text color, 80% |

Spacing: Arabic to divider 3.2u; divider to translation 3.2u; translation to reference 2.4u.

Reference format: `Surah name chapter:verse` for Quran (for example `Ash-Sharh 94:6`), `Collection and number` for hadith (for example `Sahih al-Bukhari 1`), source or surah reference for duas. Append `(excerpt)` when partial. A Quranic excerpt is shown only if it is a complete phrase.

### 8.4 Fit algorithm

1. Start Arabic at 5.6u. Lay out at the block max width.
2. If Arabic exceeds **4 lines**, or the total block height exceeds **58%** of screen height, reduce Arabic size in 0.2u steps (translation follows the ratio) until both pass.
3. Balance lines with `text-wrap: balance`. Avoid a last line with a single short word: if it happens, reduce the width in 2% steps up to 10% to rebalance.
4. Floor: Arabic never below **2.8u**. If it still does not fit at the floor, the item is flagged **Too long for a wallpaper** in the library, is excluded from automatic rotation, and the editor suggests shortening or choosing an excerpt. Text is never truncated with an ellipsis.
5. Never hyphenate or break inside an Arabic word.

### 8.5 Layouts (user-selectable, all centered)

| Layout | Description |
|---|---|
| **Classic** (default) | Arabic, khatam divider, translation, reference |
| **Minimal** | Arabic, translation, reference. No divider. Reference sits 2.0u below the translation |
| **Framed** | Classic plus a hairline inset frame, 4u from each edge, color text color at 35%, with eight-pointed star notches at the four corners. Intended for photos with a calm, even surface |

### 8.6 Legibility: scrim and contrast

The photograph must never be able to defeat the text.

- Compute the average relative luminance and the 95th percentile inside the text block rectangle (with 2u padding) of the image *after* cropping to the target screen.
- Choose the scrim color opposite to the text: `#0A1020` for light text, `#F6F3EA` for dark text.
- Scrim is a soft elliptical radial gradient centered on the text block, extending 12u beyond the block, strength α at center fading to 0. Plus a uniform global veil of 8% so the image still breathes.
- **Auto** picks the smallest α in [0.18, 0.62] such that the translation text reaches contrast ≥ **4.5:1** and Arabic reaches ≥ **7:1** against the 95th-percentile pixel inside the block.
- If α would exceed 0.62 the image is a poor candidate; the app still renders it but marks the image "Busy behind text" in the Backgrounds page and prefers other images in shuffle mode.
- Text shadow for separation: `0 0.15u 0.6u rgb(0 0 0 / 0.28)` on light text only, applied to translation and reference. **Not** applied to Arabic.

### 8.7 Text color presets

| Name | Hex | Notes |
|---|---|---|
| Ivory (default) | `#F7F3E8` | Warm, soft against dark and mid-tone photos |
| White | `#FFFFFF` | Maximum contrast |
| Pale brass | `#E8D3A0` | Ties to the brand ornament |
| Pale turquoise | `#BDE7E8` | Cool, good on deep blue and night images |
| Ink | `#19213A` | For light backgrounds; scrim switches to light |
| Custom | any hex | Picker with a live contrast readout |

The custom color picker shows the measured contrast against the current background region: `7.4 : 1 Good`, `4.8 : 1 Fine for translation, low for Arabic`, `2.1 : 1 Too low`. Status uses icon plus text, not color alone. The user may still choose a low-contrast color; the app warns but does not block.

### 8.8 Fitting backgrounds to every screen

- Backgrounds are cover-cropped to the screen's native aspect ratio around the image's **focal point** (default center, user-adjustable per image).
- Source images that would need upscaling by more than **1.25×** to cover the screen are marked "Low resolution for this screen" and a larger source is preferred when available.
- Portrait screens crop to a tall slice around the focal point. Ultrawide screens crop a wide slice.
- Never stretch. Never letterbox. Never place text outside the safe margins.

### 8.9 Output

- Render at physical pixels of each monitor (`size × scaleFactor`).
- Export JPEG at quality 92 (or PNG when the user prefers lossless in Settings). Save to the app data folder and set through the Windows wallpaper API. Use per-monitor assignment when different wallpapers are enabled.
- Set the Windows wallpaper fit mode to **Fill** (the image already matches the screen exactly).

---

## 9. Default backgrounds

Target set: **10 images**, public domain / CC0 only, credited in About.

Selection criteria:

1. A calm, low-detail central zone (no sharp subject behind where text lands).
2. Good tonal separation: either predominantly dark or predominantly light, with limited high-contrast texture at the center.
3. At least 5120 × 2880 px, sharp, no visible watermarks or text.
4. No people or animals in the foreground. Landscapes, skies, deserts, water, architecture interiors without figures, tilework or geometric patterns.
5. A varied palette that includes the brand family: deep blues, teals, warm sand, soft stone.
6. Each has an author-specified focal point.

Suggested spread: night sky, dune ridge at dusk, still water, morning mist over hills, tilework detail (low-contrast), arched corridor (no people), sky gradient, snow ridge, pale stone wall, forest canopy.

During development use two placeholders (one dark, one light) so both text color paths are exercised.

---

## 10. Components

States for every interactive component: **rest, hover, pressed, focus-visible, disabled**, plus **selected** where relevant. All transitions 120ms `cubic-bezier(0.2, 0, 0, 1)`.

### 10.1 Buttons

| Variant | Fill | Text | Border |
|---|---|---|---|
| Primary | `--accent` | `--on-accent` | none |
| Secondary | `--surface-raised` | `--text` | 1px `--border-strong` |
| Quiet | transparent | `--text` | none, hover fill `--surface-sunken` |
| Destructive | `--danger` | `#FFFFFF` (light) / `#1B0A0E` (dark) | none |

Height 36 (32 compact), padding 0 16, radius `--r-control`, label 14/500, sentence case, icon 16 optional at leading side. Disabled: fill `--surface-sunken`, text `--text-disabled`.

### 10.2 Inputs, selects, text areas

Height 36, radius `--r-control`, fill `--surface-sunken`, 1px `--border`, 2px bottom indicator `--accent` on focus (Windows 11 style). Placeholder `--text-subtle`. Arabic text areas use `dir="rtl"` and `--t-arabic-ui`.

### 10.3 Toggle and checkbox

Toggle 40 × 20, radius full, off `--surface-sunken` with `--border-strong` outline, on `--accent` fill with white or `--on-accent` thumb. Checkbox 18px, radius 4, check icon.

### 10.4 Slider

4px track `--surface-sunken`, filled portion `--accent`, 16px thumb with 2px `--surface-raised` ring and `--shadow-1`. Value tooltip above the thumb while dragging.

### 10.5 Segmented control

Track `--surface-sunken`, radius full, 32px high, 2px padding; selected segment `--surface-raised` with `--shadow-1` (light) or `--surface-raised` with `--border` (dark). Label 13/500.

### 10.6 Color swatch picker

Swatches 28px circles, 8px gap, 2px outline `--border` and an inset 1px `rgb(0 0 0 / 0.15)` ring so pale colors stay visible on light surfaces. Selected: 2px `--accent` outer ring with 2px `--surface` gap. Custom opens a popover with a hue/saturation area, hex field and the contrast readout.

### 10.7 Thumbnails and verse rows

See §7.2 and §7.3. Selected rows use `--accent-soft` with the leading bar; they do not use heavy outlines.

### 10.8 Side sheet

440px wide, slides in from the right over 200ms, `--surface-raised`, left border `--border`, `--shadow-3` in light. Contains a heading, content, and a footer with **Save changes** (primary) and **Cancel** (quiet). Esc closes. Focus is trapped while open and returns to the trigger.

### 10.9 Dialog

Used only for destructive confirmations and import errors. 420px wide, `--r-dialog`, `--shadow-3`, `--overlay-scrim` behind. Title in `--t-title`, one line of body, buttons right-aligned with the safe option left of the action.

### 10.10 Toast

Bottom-center of the content area, 360px max width, `--r-dialog`, `--surface-raised`, `--shadow-2`, icon + one sentence + optional action. Auto-dismiss after 4s (8s if it has an action). Never stacks more than two.

### 10.11 Tooltip

Dark in both themes (`#19213A` fill, `#EDEFF5` text) for consistent contrast, 12px text, 8px radius, 600ms delay. Not used for essential information.

### 10.12 Empty states

Khatam star outline (brass, 40px), one sentence, one action. Example: "You haven't added any verses yet." with **Add verse**.

### 10.13 Loading

Rendering a wallpaper usually takes under a second. If it exceeds 400ms, show a slow-rotating (4s per turn) khatam star over the preview plate with the plate dimmed 30%. No spinners elsewhere.

---

## 11. Writing and voice

Plain, respectful, short. Name things the way a user would. Sentence case. Active voice. Actions keep the same name through the whole flow.

| Situation | Text |
|---|---|
| Primary action | Set as wallpaper |
| After applying | Wallpaper updated |
| Rotation controls | Next, Pause rotation, Resume rotation |
| Add flow | Add verse, Save changes |
| Add image | Add image, Remove image |
| Remove confirmation | Remove this image? It stays in your file, only {App name} forgets it. Buttons: Remove, Cancel |
| Empty verses | You haven't added any verses yet. |
| Empty backgrounds | Add an image to use it as a background. |
| Too long | This text is too long for a wallpaper. Shorten it, or use an excerpt and mark it in the reference. |
| Low contrast | The text may be hard to read on this image. Try a lighter text color or raise Text clarity. |
| Unsupported file | This file type isn't supported. Choose a JPG, PNG or WebP image. |
| Image too small | This image is small for your screen and may look soft. |
| Wallpaper failed | Couldn't set the wallpaper. Windows blocked the change. Try again, or check that wallpaper changes aren't restricted on this PC. |
| Monitor disconnected | A screen was disconnected. Its wallpaper will return when you plug it back in. |
| Reset | Reset to built-in content? Your added verses and images will be removed. |

Errors never apologize and always say what to do next. Do not use exclamation marks. Do not use the word "please" in errors.

Respect for the content: refer to items as "verses", "hadith" and "duas". Do not abbreviate sacred names or titles. Use "Allah" as supplied by the source text. Do not add emoji, jokes or playful phrasing anywhere in the app.

---

## 12. Motion

| Token | Value | Use |
|---|---|---|
| `--dur-fast` | 120ms | Hover, press, focus, toggles |
| `--dur-base` | 200ms | Side sheets, menus, selection |
| `--dur-slow` | 400ms | Wallpaper crossfade |
| `--ease` | `cubic-bezier(0.2, 0, 0, 1)` | Everything |

- **The one orchestrated moment**: when the wallpaper changes (Next, Set as wallpaper, or the timer fires while the window is open), the preview plate crossfades old to new over 400ms and the reference line fades in 80ms after. This echoes what the desktop does.
- No entrance animations on page load. No staggered list reveals. No parallax. No hover lift on cards.
- Respect `prefers-reduced-motion: reduce`: remove the crossfade (instant swap), remove the first-launch pulse, and make side sheets appear without sliding.

---

## 13. Accessibility

Target **WCAG 2.2 AA** for the interface.

- Contrast: body text ≥ 4.5:1, large text and UI boundaries ≥ 3:1, in both themes (values listed in §3).
- Focus: always visible. `outline: 2px solid var(--focus-ring); outline-offset: 2px;` on every focusable element. Never remove it. On accent-filled buttons, add a second inner ring of `--surface` so it is visible in both themes.
- Keyboard: full operation without a mouse. Left rail uses roving tabindex with arrow keys. Logical tab order. Esc closes sheets, dialogs and popovers.
- Shortcuts: `Ctrl+N` Next wallpaper, `Ctrl+Enter` Set as wallpaper, `Ctrl+,` Settings, `Ctrl+F` search in Verses.
- Hit targets: minimum 32 × 32px (40 × 40 for icon-only buttons on touch screens).
- Screen readers: every Arabic element has `lang="ar"` and `dir="rtl"`; translation has `lang="en"`. Preview plate has an accessible description reading the verse, translation and reference. Toasts use `role="status"`. Dialogs use `role="dialog"` with `aria-labelledby`.
- Scaling: UI is usable at 100% to 200% Windows display scaling and with the "Make text bigger" system setting. No fixed heights on text containers.
- Windows High Contrast (`forced-colors: active`): use `CanvasText`, `Canvas`, `Highlight`, `ButtonText`; selected items add a 2px outline, not just a fill; the preview plate keeps a `CanvasText` border.
- Color is never the only signal (selection adds a check, contrast readout adds text, status uses icon plus words).

---

## 14. Store and brand assets

Check the current Microsoft Store (Partner Center) asset requirements before submission; this list is a design checklist, not a substitute.

- **App icon set**: square tile (mark centered with 16% padding on `#0C1220`), plus scale variants for 44, 71, 150, 310 and wide 310 × 150 tiles, and the Windows target-size icons (16, 24, 32, 48, 256).
- **Tray icon**: single-color khatam outline, with light and dark taskbar variants, at 16, 20 and 24px.
- **Store screenshots**: at least four, 16:9, at 1920 × 1080 (or the minimum Partner Center currently requires). Cover: Now (light theme), Now (dark theme) with a different verse, Verses, Screens with two monitors, and a Settings view. Use real built-in content and the real preview. Do not mock a desktop with fake icons.
- **Store hero art**: the verse plate full bleed, no interface, no added text.
- **Store listing tone**: calm, specific, brief. Lead with what it does: "Shows a verse, hadith or dua on your desktop, with its English translation."

---

## 15. Implementation notes for the build

- Use a design-token file (`tokens.css`) containing the variables in §3, plus `tokens.json` for the wallpaper renderer (type scale, ratios, layout numbers from §8). One source of truth for the app and the renderer.
- The wallpaper renderer is a separate HTML template rendered in a hidden `BrowserWindow` (or `OffscreenCanvas` with the same CSS layout rules) at the target resolution, then captured. This guarantees the preview and the final file match.
- Bundle all fonts locally. Preload them before the first render and wait for `document.fonts.ready` so fallbacks never end up in a final image.
- Keep the interface framework-agnostic in this spec; any component library may be used provided its output is re-skinned by these tokens. Prefer native-feeling Windows controls behavior (focus, keyboard, scrollbars).
- Scrollbars: thin (10px), thumb `--border-strong`, track transparent, radius full; expand to 14px on hover.
- Respect system DPI changes and monitor hot-plug: re-render affected screens only.
- Persist user choices (theme, layout, colors, timer, per-screen assignments) in the app data folder as JSON.

---

## 16. Definition of done

- [ ] Every screen reviewed in light and dark themes and in High Contrast.
- [ ] Every Arabic string displays with all diacritics visible and correctly attached at default, smallest and largest text sizes.
- [ ] Wallpaper tested at 1366 × 768, 1920 × 1080, 1920 × 1200, 2560 × 1440, 3440 × 1440, 3840 × 2160, 5120 × 1440 (super ultrawide), 3000 × 2000 (3:2), and portrait 1080 × 1920, plus a two-monitor mixed-DPI setup.
- [ ] The longest built-in item fits without truncation; an over-long user item is flagged, not clipped.
- [ ] Contrast guarantees in §8.6 hold on all ten default backgrounds with every text color preset.
- [ ] Keyboard-only walkthrough completes: choose a verse, choose a background, set wallpaper, change timer.
- [ ] Reduced motion honored.
- [ ] No network request for fonts, icons or images at runtime.
- [ ] Image credits and font licenses listed in About.

---

## 17. Quick reference

| Decision | Value |
|---|---|
| Themes | Light "Alabaster", Dark "Night Lapis", follows system by default |
| Accent | `#0F6E76` light, `#5CC4C8` dark |
| Ornament | Brass `#8C6A1F` light, `#D6B66E` dark; khatam star only |
| UI font | Hanken Grotesk |
| Titles and translation | Newsreader |
| Arabic | Amiri Quran (Quran), Amiri (hadith, dua) |
| Control radius | 8px (plate 6, card 12, dialog 16) |
| Spacing base | 4px |
| Wallpaper unit | `u = min(w, h) / 100` |
| Arabic size | start 5.6u, floor 2.8u, line-height 2.0 |
| Text block | Centered; center at 46% height; max 64% width (cap 120u) |
| Contrast target | Translation ≥ 4.5:1, Arabic ≥ 7:1 |
| Default timer | 30 minutes |
| Multi-monitor default | Same wallpaper on all screens, per-screen override in Settings and Screens |