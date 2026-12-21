<div align="center">

# Site Viewer

**Preview a static website on phone, tablet and desktop sizes side by side, with live reload and synced scrolling.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-3776AB.svg)](https://www.python.org/)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D6.svg)](#installation)
[![Dependencies](https://img.shields.io/badge/dependencies-none-brightgreen.svg)](#how-it-works)
[![Latest release](https://img.shields.io/github/v/release/Marco-Mele/site-viewer)](https://github.com/Marco-Mele/site-viewer/releases/latest)

<img src="docs/screenshot.png" alt="Site Viewer showing the same page on an iPhone and a 1440 px desktop" />

</div>

## Why

Browser device toolbars show one viewport at a time. Site Viewer shows the same page at several widths **at once**, keeps them in sync while you scroll and click, and refreshes them every time you save a file. No browser extension, no Node.js, no build step: just a single executable, or one Python file that uses only the standard library.

## Features

- **Side-by-side views** – any mix of phones, tablets and desktops, with ready-made presets and custom sizes.
- **Live reload** – every view refreshes when you save a file. CSS-only changes are hot-swapped without reloading the page.
- **Synced scrolling** – scroll one view and the others follow proportionally. Hold <kbd>Alt</kbd> to scroll a single view.
- **Synced navigation** – click a link in one view and every view opens the same page.
- **Mobile emulation** – mobile user agent, `maxTouchPoints`, and `pointer` / `hover` media queries rewritten for small views.
- **Manual breakpoint hunting** – drag the handle on the right edge of a view to resize it live.
- **Real pages** – the site is served over HTTP, so relative paths, `fetch()`, forms and JavaScript all work as in production.
- **Helpful warnings** – a badge flags pages missing `<meta name="viewport">`.
- **Remembers your layout** – devices, sizes and options are saved per site.
- **Local only** – the server listens on `127.0.0.1`, so nothing is exposed to the network.

## Installation

### Windows executable (recommended)

1. Download `Site-Viewer.exe` from the [latest release](https://github.com/Marco-Mele/site-viewer/releases/latest).
2. Put it anywhere, for example on your Desktop. Nothing else is needed, not even Python.

> [!NOTE]
> The executable is not code-signed, so Windows SmartScreen may show *"Windows protected your PC"* the first time.
> Click **More info → Run anyway**.

### From source (any OS with Python)

```bash
git clone https://github.com/Marco-Mele/site-viewer.git
cd site-viewer
python viewer.py demo
```

Requires Python 3.9 or later. There are no third-party dependencies.

## Usage

There are three ways to open a site with the executable:

| Method | How |
|---|---|
| **Drag and drop** | Drop an `.html` file, or a whole site folder, onto `Site Viewer.exe`. |
| **Double-click** | Start `Site Viewer.exe` and pick an `.html` file in the dialog. |
| **Send to menu** | Run `add-to-send-to.bat` once. After that, right-click any `.html` file and choose **Send to → Site Viewer**. |

While the preview is running, a small control window shows the address and offers **Open in browser**, **Open another site…** and **Close**. Closing that window stops the preview.

### Command line

```bash
python viewer.py [path] [options]
```

| Option | Description |
|---|---|
| `path` | An `.html` file or a site folder. A folder opens its `index.html`. Without a path, a file picker opens. |
| `--root DIR` | Site root, if it differs from the file's folder. Useful for root-relative URLs such as `/css/main.css`. |
| `--port N` | Listen on a fixed port instead of a random free one. |
| `--no-browser` | Do not open the browser automatically. |
| `--panel` / `--no-panel` | Show the control window instead of console output. This is the default in the executable. |
| `-v`, `--verbose` | Log every HTTP request. |

Examples:

```bash
python viewer.py C:\projects\my-site
python viewer.py pages/about.html --root .
python viewer.py index.html --port 8080 --no-browser
```

### Toolbar

| Control | Action |
|---|---|
| Page list / path box | Jump to another page of the site. |
| ⟳ | Reload every view, keeping the scroll position. |
| **scroll** | Sync scrolling between views. |
| **link** | Sync navigation between views. |
| **live** | Reload automatically when a file changes. |
| **touch** | Emulate touch and a mobile user agent in small views. |
| **Fit / 100% / 75% …** | Zoom level of the views. |
| **Preset…** | Ready-made layouts, such as Mobile + Desktop or the 360 / 768 / 1024 / 1440 breakpoints. |
| **+ view** | Add a view. |

Each view has its own device menu, editable width × height, and buttons to rotate (↻), reload (⟳) and close (✕) it.

**Keyboard shortcuts:** <kbd>R</kbd> reloads all views, <kbd>A</kbd> adds a view, <kbd>F</kbd> resets the zoom to *Fit*.

## What is emulated, and what is not

Each view is a real browser frame exactly as wide as the chosen device. That means:

| | |
|---|---|
| ✅ | Width-based media queries such as `@media (max-width: 600px)` |
| ✅ | Layout, responsive images, `vw` / `vh`, `position: sticky`, smooth scrolling, animations |
| ✅ | JavaScript, clicks, forms, hamburger menus |
| ✅ | Mobile `navigator.userAgent` and `maxTouchPoints`, for sites that sniff the user agent |
| ✅ | `@media (pointer: coarse)` and `(hover: none)`, rewritten on the fly in stylesheets and `matchMedia` |
| ⚠️ | Real touch gestures (swipe, pinch): the mouse is still a mouse |
| ⚠️ | Device pixel ratio and Safari/iOS rendering quirks, which no desktop simulator reproduces |
| ⚠️ | Pages without `<meta name="viewport">` are not shrunk like on a real phone, but the viewer flags them with a badge |

## How it works

`viewer.py` starts a small HTTP server bound to `127.0.0.1` that:

1. **Serves the site folder** like a real web server, avoiding the limitations of `file://`.
2. **Injects `ui/shim.js`** at the top of every HTML page. The shim reads the pane's profile from `window.name` and adapts the user agent, touch support and media queries.
3. **Watches the files** for changes and notifies the viewer over Server-Sent Events. CSS-only changes are hot-swapped; anything else reloads the views and keeps their scroll position.

All views share the same origin as the viewer, which is what lets it read and sync their scroll position, title and URL.

## Project structure

```
├── viewer.py              HTTP server, file watcher, CLI and control window
├── ui/
│   ├── viewer.html        Toolbar and page layout
│   ├── viewer.css         Viewer styles
│   ├── viewer.js          Views, zoom, synced scrolling and navigation
│   └── shim.js            Mobile emulation injected into every page
├── demo/                  Sample site to try the viewer
├── scripts/make_icon.py   Dependency-free icon generator
├── icon.ico               Application icon
├── build.bat              Builds dist\Site Viewer.exe with PyInstaller
├── run.bat                Runs the viewer from source (drag-and-drop friendly)
└── add-to-send-to.bat     Adds Site Viewer to the Explorer "Send to" menu
```

## Building the executable

On Windows, double-click `build.bat`, or run it from a terminal. It installs [PyInstaller](https://pyinstaller.org/) the first time, regenerates the icon and writes `dist\Site Viewer.exe` in about a minute.

To try changes without rebuilding, run `python viewer.py demo`.

## Contributing

Bug reports and pull requests are welcome. For larger changes, please open an issue first to discuss what you would like to change.

## License

Distributed under the [MIT License](LICENSE).
