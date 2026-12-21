# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-21

First public release.

### Added

- Side-by-side preview of a static site at multiple viewport sizes, with device presets and custom sizes.
- Live reload on file save, with CSS hot-swapping that keeps the page state.
- Proportional scroll sync between views, with <kbd>Alt</kbd> to scroll a single view.
- Navigation sync between views.
- Mobile emulation: user agent, touch points, and `pointer` / `hover` media queries.
- Draggable handle to resize a view and look for breakpoints.
- Warning badge for pages missing `<meta name="viewport">`.
- Layout and options saved per site.
- Standalone Windows executable with a small control window, file picker and drag-and-drop support.
- Explorer "Send to" integration (`add-to-send-to.bat`).
- Command-line interface with `--root`, `--port`, `--no-browser`, `--panel` and `--verbose`.
- Bundled demo site.

[1.0.0]: https://github.com/Marco-Mele/site-viewer/releases/tag/v1.0.0
