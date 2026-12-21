#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Site Viewer - side-by-side mobile / tablet / desktop preview of a static website.

Usage:
    python viewer.py                    opens a dialog to pick an HTML file
    python viewer.py index.html         opens that file
    python viewer.py C:/my-site         opens the folder (looks for index.html)
    python viewer.py site.html --port 8080 --no-browser
    python viewer.py pages/about.html --root .   (different site root)

The server only listens on 127.0.0.1: nobody on the network can connect to it.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import queue
import re
import socket
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

FROZEN = getattr(sys, "frozen", False)      # True inside the bundled .exe

# In the bundled .exe, PyInstaller extracts the ui/ folder into _MEIPASS.
if FROZEN:
    APP_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
else:
    APP_DIR = Path(__file__).resolve().parent

UI_DIR = APP_DIR / "ui"
PREFIX = "/__vp__"

# File extensions watched for live reload
WATCH_EXT = {
    ".html", ".htm", ".css", ".js", ".mjs", ".json", ".svg", ".png", ".jpg",
    ".jpeg", ".gif", ".webp", ".avif", ".woff", ".woff2", ".ttf", ".otf",
}
SKIP_DIRS = {"node_modules", "__pycache__", "venv", ".venv", "vendor"}

for _ext, _mime in (
    (".js", "text/javascript"), (".mjs", "text/javascript"),
    (".svg", "image/svg+xml"), (".webp", "image/webp"),
    (".avif", "image/avif"), (".woff2", "font/woff2"),
    (".woff", "font/woff"), (".json", "application/json"),
):
    mimetypes.add_type(_mime, _ext)

HEAD_RE = re.compile(rb"<head[^>]*>", re.IGNORECASE)
HTML_RE = re.compile(rb"<html[^>]*>", re.IGNORECASE)
CHARSET_RE = re.compile(rb"<meta[^>]*charset[^>]*>", re.IGNORECASE)
SHIM_TAG = b'\n<script src="' + PREFIX.encode() + b'/ui/shim.js"></script>'

VERBOSE = False


# --------------------------------------------------------------------------- #
#  Event channel (SSE) to the viewer page
# --------------------------------------------------------------------------- #
class Bus:
    def __init__(self) -> None:
        self._clients = set()
        self._lock = threading.Lock()

    def subscribe(self) -> queue.Queue:
        q: queue.Queue = queue.Queue()
        with self._lock:
            self._clients.add(q)
        return q

    def unsubscribe(self, q: queue.Queue) -> None:
        with self._lock:
            self._clients.discard(q)

    def send(self, event: str, data) -> None:
        payload = ("event: %s\ndata: %s\n\n" % (event, json.dumps(data))).encode("utf-8")
        with self._lock:
            targets = list(self._clients)
        for q in targets:
            q.put(payload)


# --------------------------------------------------------------------------- #
#  File watcher: compares modification times at regular intervals
# --------------------------------------------------------------------------- #
class Watcher(threading.Thread):
    def __init__(self, root: Path, bus: Bus, interval: float = 0.4) -> None:
        super().__init__(daemon=True)
        self.root = str(root)
        self.bus = bus
        self.interval = interval

    def scan(self) -> dict:
        found = {}
        for dirpath, dirnames, filenames in os.walk(self.root):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
            for name in filenames:
                if os.path.splitext(name)[1].lower() not in WATCH_EXT:
                    continue
                path = os.path.join(dirpath, name)
                try:
                    found[path] = os.stat(path).st_mtime_ns
                except OSError:
                    continue
            if len(found) > 8000:      # huge folders: stop here
                return found
        return found

    def run(self) -> None:
        previous = self.scan()
        while True:
            time.sleep(self.interval)
            try:
                current = self.scan()
            except Exception:
                continue
            changed = [p for p, m in current.items() if previous.get(p) != m]
            changed += [p for p in previous if p not in current]
            if changed:
                relative = [os.path.relpath(p, self.root).replace("\\", "/") for p in changed]
                self.bus.send("change", {
                    "files": relative[:40],
                    "cssOnly": all(p.lower().endswith(".css") for p in changed),
                })
            previous = current


# --------------------------------------------------------------------------- #
#  HTTP server
# --------------------------------------------------------------------------- #
class Handler(BaseHTTPRequestHandler):
    server_version = "SiteViewer/1.0"
    protocol_version = "HTTP/1.1"

    root = Path(".")
    bus = Bus()
    target = "/index.html"

    # ---- helpers -------------------------------------------------------- #
    def log_message(self, fmt, *args):
        if VERBOSE:
            sys.stderr.write("  %s\n" % (fmt % args))

    def send_bytes(self, data, ctype, status=200, extra=None, body=True):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store, must-revalidate")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if body:
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                pass

    def send_json(self, obj, body=True):
        self.send_bytes(json.dumps(obj).encode("utf-8"),
                        "application/json; charset=utf-8", body=body)

    def send_error_page(self, status, message, body=True):
        html = ("<!doctype html><meta charset='utf-8'>"
                "<style>body{font:15px/1.6 system-ui;background:#12141a;color:#c9d1d9;padding:48px}"
                "code{background:#1d2027;padding:2px 6px;border-radius:5px}</style>"
                "<h2>%d</h2><p>%s</p>" % (status, message)).encode("utf-8")
        self.send_bytes(html, "text/html; charset=utf-8", status=status, body=body)

    # ---- routing ---------------------------------------------------------- #
    def do_GET(self):
        self.route(body=True)

    def do_HEAD(self):
        self.route(body=False)

    def route(self, body=True):
        path = unquote(urlparse(self.path).path)

        if path in (PREFIX, PREFIX + "/"):
            return self.serve_ui("viewer.html", body)
        if path.startswith(PREFIX + "/ui/"):
            return self.serve_ui(path[len(PREFIX) + 4:], body)
        if path == PREFIX + "/events":
            return self.serve_events()
        if path == PREFIX + "/api/info":
            return self.send_json({
                "target": self.target,
                "root": str(self.root),
                "pages": self.list_pages(),
            }, body)
        return self.serve_static(path, body)

    # ---- viewer UI assets ------------------------------------------------ #
    def serve_ui(self, name, body=True):
        path = (UI_DIR / name).resolve()
        if not path.is_file() or not path.is_relative_to(UI_DIR):
            return self.send_error_page(404, "Viewer resource not found: %s" % name, body)
        ctype = mimetypes.guess_type(str(path))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        self.send_bytes(path.read_bytes(), ctype, body=body)

    # ---- live-reload event stream ---------------------------------------- #
    def serve_events(self):
        q = self.bus.subscribe()
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            self.wfile.write(b"retry: 1500\n\n")
            self.wfile.flush()
            while True:
                try:
                    payload = q.get(timeout=15)
                except queue.Empty:
                    payload = b": ping\n\n"          # keeps the connection alive
                self.wfile.write(payload)
                self.wfile.flush()
        except Exception:
            pass
        finally:
            self.bus.unsubscribe(q)

    # ---- site files ------------------------------------------------------- #
    def resolve(self, path):
        candidate = (self.root / path.lstrip("/")).resolve()
        if candidate == self.root or candidate.is_relative_to(self.root):
            return candidate
        return None

    def serve_static(self, path, body=True):
        target = self.resolve(path)
        if target is None:
            return self.send_error_page(403, "Path is outside the site folder.", body)

        if target.is_dir():
            index = next((c for c in ("index.html", "index.htm") if (target / c).is_file()), None)
            if index is None:
                return self.serve_listing(target, path, body)
            target = target / index

        if not target.is_file():
            if path == "/favicon.ico":
                return self.send_bytes(b"", "image/x-icon", status=404, body=body)
            return self.send_error_page(404, "File not found: <code>%s</code>" % path, body)

        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"

        if target.suffix.lower() in (".html", ".htm"):
            return self.send_bytes(self.inject(target.read_bytes()),
                                   "text/html; charset=utf-8", body=body)

        if ctype.startswith("text/") or ctype in ("application/json", "image/svg+xml"):
            ctype += "; charset=utf-8"

        size = target.stat().st_size
        range_header = self.headers.get("Range")
        if range_header and range_header.startswith("bytes="):
            try:
                start_s, _, end_s = range_header[6:].partition("-")
                start = int(start_s) if start_s else 0
                end = int(end_s) if end_s else size - 1
                end = min(end, size - 1)
                if start <= end:
                    with target.open("rb") as fh:
                        fh.seek(start)
                        chunk = fh.read(end - start + 1)
                    return self.send_bytes(chunk, ctype, status=206, body=body, extra={
                        "Content-Range": "bytes %d-%d/%d" % (start, end, size),
                        "Accept-Ranges": "bytes",
                    })
            except ValueError:
                pass

        self.send_bytes(target.read_bytes(), ctype, body=body,
                        extra={"Accept-Ranges": "bytes"})

    @staticmethod
    def inject(data):
        """Inserts the shim as the first script of the page, right after the charset."""
        head = HEAD_RE.search(data) or HTML_RE.search(data)
        if not head:
            return SHIM_TAG + data
        cut = head.end()
        charset = CHARSET_RE.search(data, cut, cut + 1024)
        if charset:
            cut = charset.end()
        return data[:cut] + SHIM_TAG + data[cut:]

    def serve_listing(self, folder, path, body=True):
        rows = []
        for entry in sorted(folder.iterdir(), key=lambda p: (p.is_file(), p.name.lower())):
            suffix = "/" if entry.is_dir() else ""
            href = path.rstrip("/") + "/" + entry.name + suffix
            rows.append("<li><a href='%s'>%s%s</a></li>" % (href, entry.name, suffix))
        html = ("<!doctype html><meta charset='utf-8'><title>%s</title>"
                "<style>body{font:15px/1.8 system-ui;background:#12141a;color:#c9d1d9;padding:40px}"
                "a{color:#7cc4ff;text-decoration:none}a:hover{text-decoration:underline}"
                "ul{list-style:none;padding:0}</style><h2>%s</h2><ul>%s</ul>"
                % (path, path, "".join(rows))).encode("utf-8")
        self.send_bytes(html, "text/html; charset=utf-8", body=body)

    def list_pages(self):
        pages = []
        for dirpath, dirnames, filenames in os.walk(self.root):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".")]
            for name in filenames:
                if os.path.splitext(name)[1].lower() in (".html", ".htm"):
                    rel = os.path.relpath(os.path.join(dirpath, name), self.root)
                    pages.append("/" + rel.replace("\\", "/"))
            if len(pages) > 300:
                break
        return sorted(pages, key=lambda p: (p.count("/"), p.lower()))


# --------------------------------------------------------------------------- #
#  Startup
# --------------------------------------------------------------------------- #
def pick_file():
    """File picker dialog (tkinter is part of the standard library)."""
    try:
        import tkinter as tk
        from tkinter import filedialog
        window = tk.Tk()
        window.withdraw()
        window.attributes("-topmost", True)
        chosen = filedialog.askopenfilename(
            title="Choose the HTML file to preview",
            filetypes=[("Web pages", "*.html *.htm"), ("All files", "*.*")],
        )
        window.destroy()
        return chosen or None
    except Exception:
        return None


def launch_another(path):
    """Opens another site in a new, independent instance."""
    import subprocess
    if FROZEN:
        command = [sys.executable, path]
    else:
        command = [sys.executable, str(Path(__file__).resolve()), path]
    try:
        subprocess.Popen(command, close_fds=True)
    except Exception:
        pass


def run_panel(url, root, target):
    """Small control window shown by the .exe instead of a console."""
    import tkinter as tk

    win = tk.Tk()
    win.title("Site Viewer")
    win.resizable(False, False)
    win.configure(bg="#ffffff")
    try:
        win.iconbitmap(str(APP_DIR / "icon.ico"))
    except Exception:
        pass

    tk.Label(win, text="Preview running", bg="#ffffff", fg="#12141a",
             font=("Segoe UI Semibold", 14)).grid(row=0, column=0, columnspan=3,
                                                  sticky="w", padx=18, pady=(16, 2))
    tk.Label(win, text="Save a file and every view refreshes automatically.",
             bg="#ffffff", fg="#6b7386", font=("Segoe UI", 9)
             ).grid(row=1, column=0, columnspan=3, sticky="w", padx=18, pady=(0, 12))

    def row(index, label, value, selectable=False):
        tk.Label(win, text=label, bg="#ffffff", fg="#6b7386", font=("Segoe UI", 9)
                 ).grid(row=index, column=0, sticky="w", padx=(18, 8), pady=2)
        if selectable:
            # An Entry instead of a Label, so the address can be selected and copied.
            # It is not set to "readonly" (Tk would draw it with different colors):
            # typing is blocked while copy and selection still work.
            box = tk.Entry(win, font=("Consolas", 10), relief="flat", bg="#f2f4f8",
                           fg="#12141a", width=32, justify="left",
                           highlightthickness=0, insertwidth=0)
            box.insert(0, value)
            box.bind("<Key>", lambda event: None if event.state & 0x4 else "break")
            box.bind("<FocusIn>", lambda event: box.select_range(0, "end"))
            box.grid(row=index, column=1, columnspan=2, sticky="we", padx=(0, 18), pady=2,
                     ipady=3)
        else:
            tk.Label(win, text=value, bg="#ffffff", fg="#12141a", font=("Segoe UI", 9),
                     anchor="w", justify="left", wraplength=300
                     ).grid(row=index, column=1, columnspan=2, sticky="w", padx=(0, 18), pady=2)

    row(2, "Folder", str(root))
    row(3, "Page", target)
    row(4, "Address", url, selectable=True)

    def another():
        chosen = pick_file()
        if chosen:
            launch_another(chosen)

    buttons = tk.Frame(win, bg="#ffffff")
    buttons.grid(row=5, column=0, columnspan=3, sticky="we", padx=18, pady=(16, 16))

    tk.Button(buttons, text="Open in browser", font=("Segoe UI", 9), relief="flat",
              bg="#2f6df6", fg="#ffffff", activebackground="#2559d0",
              activeforeground="#ffffff", cursor="hand2", padx=14, pady=6,
              command=lambda: webbrowser.open(url)).pack(side="left")
    tk.Button(buttons, text="Open another site…", font=("Segoe UI", 9), relief="flat",
              bg="#e9edf5", fg="#12141a", activebackground="#dbe2ef",
              cursor="hand2", padx=14, pady=6, command=another).pack(side="left", padx=8)
    tk.Button(buttons, text="Close", font=("Segoe UI", 9), relief="flat",
              bg="#e9edf5", fg="#12141a", activebackground="#dbe2ef",
              cursor="hand2", padx=14, pady=6, command=win.destroy).pack(side="right")

    win.update_idletasks()
    win.eval("tk::PlaceWindow . center")
    win.mainloop()


def complain(message, panel):
    """Prints to the console; in the .exe (no console) also shows a message box."""
    print(message)
    if panel:
        try:
            import tkinter as tk
            from tkinter import messagebox
            hidden = tk.Tk()
            hidden.withdraw()
            messagebox.showerror("Site Viewer", message)
            hidden.destroy()
        except Exception:
            pass


def free_port(preferred=0):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind(("127.0.0.1", preferred))
        except OSError:
            sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def main():
    global VERBOSE

    parser = argparse.ArgumentParser(description="Side-by-side mobile and desktop preview of a static website.")
    parser.add_argument("path", nargs="?", help="an .html file or the site folder")
    parser.add_argument("--root", help="site root folder (default: the folder of the file)")
    parser.add_argument("--port", type=int, default=0, help="port to listen on (default: any free port)")
    parser.add_argument("--no-browser", action="store_true", help="do not open the browser")
    parser.add_argument("--panel", action=argparse.BooleanOptionalAction, default=None,
                        help="show a small control window instead of the console (default in the .exe)")
    parser.add_argument("-v", "--verbose", action="store_true", help="log HTTP requests")
    args = parser.parse_args()

    VERBOSE = args.verbose
    panel = FROZEN if args.panel is None else args.panel

    raw = args.path or pick_file()
    if not raw:
        return 1                       # the user cancelled the file picker

    given = Path(raw).expanduser().resolve()
    if not given.exists():
        complain("Path does not exist:\n%s" % given, panel)
        return 1

    if given.is_dir():
        root = given
        entry = next((c for c in ("index.html", "index.htm") if (root / c).is_file()), None)
        if entry is None:
            found = sorted(root.rglob("*.html"))
            if not found:
                complain("No .html file found in:\n%s" % root, panel)
                return 1
            entry = found[0].relative_to(root).as_posix()
        target = "/" + entry
    else:
        root = Path(args.root).expanduser().resolve() if args.root else given.parent
        try:
            target = "/" + given.relative_to(root).as_posix()
        except ValueError:
            complain("The file is not inside the given root folder.", panel)
            return 1

    Handler.root = root
    Handler.target = target
    Handler.bus = Bus()

    port = free_port(args.port)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    httpd.daemon_threads = True

    Watcher(root, Handler.bus).start()

    url = "http://127.0.0.1:%d%s/" % (port, PREFIX)
    print("")
    print("  Site Viewer is running")
    print("  ---------------------------------------------")
    print("  folder   : %s" % root)
    print("  page     : %s" % target)
    print("  viewer   : %s" % url)
    print("  ---------------------------------------------")
    print("  Save a file and the preview refreshes automatically.")
    print("  Press CTRL+C in this window to quit.")
    print("")

    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    if not args.no_browser:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        if panel:
            run_panel(url, root, target)
        else:
            while True:
                time.sleep(0.5)
    except KeyboardInterrupt:
        print("\n  Stopped.")
    finally:
        httpd.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
