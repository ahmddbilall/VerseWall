# VerseWall Content Dataset Guide

This directory holds static content sets bundled into VerseWall at build time:

- `content/demo/`: Placeholder dataset used during development and CI. It is intentionally small and is not the production collection.
- `content/release/`: The production collection, committed with its text data and built-in background images. It contains 10 Quran items, 10 hadith, and 10 duas.

Select the active set with the `CONTENT_SET` environment variable (`demo` or `release`). Content validation/build commands default to `demo` for development; the Microsoft Store package command defaults to `release`. To build the production bundle locally, set `CONTENT_SET=release` before running `npm run content:build`. If the selected set is missing or invalid, `content:validate` and `content:build` fail immediately without falling back.

## Directory Structure

Each content set (`demo/` or `release/`) must contain:

```text
items.json
backgrounds.json
images/
  <image files referenced by backgrounds.json>
```

## `items.json` Format

```json
{
  "version": 1,
  "items": [
    {
      "id": "verse-01",
      "kind": "quran",
      "arabic": "(Arabic text verbatim)",
      "english": "(English translation verbatim)",
      "reference": "(Display reference)",
      "source": "(Key from sources array)",
      "demo": false
    }
  ],
  "sources": [
    {
      "key": "(source key)",
      "text": "(Attribution line shown on the About screen)"
    }
  ]
}
```

### Rules for `items.json`

- `kind` must be one of `quran`, `hadith`, or `dua`.
- Every `id` must be unique.
- `arabic` and `english` are required and never trimmed, normalized, or altered by code.
- Every `source` key must match an entry in `sources`.
- The production collection contains 10 `quran`, 10 `hadith`, and 10 `dua` items (validator warns if a count differs from 10 and errors in release mode if any kind has 0 items).
- Every item must fit at `1920x1080` with default style and font scale `>= 0.7` without shortening in code.
- In `release` mode, `demo` must be `false` on every item.

## `backgrounds.json` Format

```json
{
  "version": 1,
  "backgrounds": [
    {
      "id": "bg-01",
      "file": "images/bg-01.jpg",
      "focalX": 0.5,
      "focalY": 0.5,
      "credit": "(Photographer, source URL, license)",
      "demo": false
    }
  ]
}
```

### Rules for `backgrounds.json`

- Every `id` must be unique.
- `file` is relative to the content set directory and must exist.
- `focalX` and `focalY` must be numbers between `0` and `1`.
- `credit` is required and displayed on the About screen.
- In `release` mode:
  - `demo` must be `false` on every background.
  - Dimensions must be at least `5000` px on the long side and `3200` px on the short side (`6000x4000` 3:2 preferred).
  - Keep the center region calm (sky, water, soft texture) so centered text remains legible.

## Commands

- `npm run content:demo-assets` — generate synthetic demo images in `content/demo/images/`
- `npm run content:validate` — validate the selected `CONTENT_SET`
- `$env:CONTENT_SET='release'; npm run content:validate` — validate production content
- `$env:CONTENT_SET='release'; npm run content:build` — build production data into `resources/content.json` and `resources/backgrounds/`
