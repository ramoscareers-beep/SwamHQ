"""Read-only office for Codex, Claude Code and Google Antigravity. Python 3.11+."""
import argparse
import gzip
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import sys
import threading
from urllib.parse import urlsplit, parse_qs, urlencode
import webbrowser

from monitor import Monitor, dump
from observe import HOME, FEEDS

WEB = Path(__file__).resolve().parent / "web"
CACHE = Path(os.getenv("LOCALAPPDATA") or Path.home() / ".local" / "share") / "SwamHQ"
TYPES = {".html":"text/html", ".css":"text/css", ".js":"text/javascript", ".svg":"image/svg+xml", ".woff2":"font/woff2"}


class Viewer(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        host = f"127.0.0.1:{self.server.server_port}"
        if (self.headers.get("Host") != host or self.headers.get("Origin", f"http://{host}") != f"http://{host}"
                or self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site")):
            return self.send_error(403)
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        monitor = self.server.monitor
        mime = "application/json"
        if url.path.startswith("/api/"):
            if self.headers.get("X-SwamHQ") != "observer":
                return self.send_error(403)
            if url.path == "/api/events":
                try:
                    after = int(query.get("after", ["0"])[0])
                    if not 0 <= after < 2**63:
                        raise ValueError
                except ValueError:
                    return self.send_error(400)
                data = monitor.snapshot(after)
            elif url.path == "/api/preview":
                data = dump(monitor.preview(query.get("event", [""])[0])).encode()
            elif url.path == "/api/history":
                try:
                    data = monitor.history(query.get("before", [""])[0])
                except ValueError:
                    return self.send_error(400)
            else:
                return self.send_error(404)
        else:
            name = url.path[1:] or "index.html"
            path = WEB / name
            if not (path.suffix in TYPES and path.resolve().parent == WEB and path.is_file()):
                return self.send_error(404)
            data = path.read_bytes()
            mime = TYPES[path.suffix]
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
        if "gzip" in self.headers.get("Accept-Encoding", "") and len(data) > 18000:
            data = gzip.compress(data, compresslevel=2)
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except (ConnectionError, TimeoutError):
            pass


def serve(args):
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Viewer)
    url = f"http://127.0.0.1:{server.server_port}/"
    if args.project:
        url += "?" + urlencode({"project":args.project})
    database = "office.sqlite3" if not args.only else f"{args.only}.sqlite3"
    monitor = Monitor(args.sessions, args.feeds, args.cache / database,
                      claude=args.claude_projects if args.only in (None, "claude") else None,
                      brain=args.antigravity_brain if args.only in (None, "antigravity") else None,
                      antigravity=args.antigravity_feeds if args.only in (None, "antigravity") else None,
                      codex=args.only in (None, "codex"))
    server.monitor = monitor
    monitor.scan()
    thread = threading.Thread(target=monitor.run, daemon=True)
    thread.start()
    if sys.stdout:
        print(f"SwamHQ   {url}\nRead-only viewer. Press Ctrl+C here to stop the monitor.", flush=True)
    worker = None
    try:
        if args.desktop and not args.no_browser:
            from desktop import show
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            show(url, args)
        else:
            if not args.no_browser:
                webbrowser.open(url)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if worker:
            server.shutdown()
            worker.join()
        server.server_close()
        monitor.stop.set()
        thread.join(3)
        if not thread.is_alive():
            monitor.writer.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sessions", type=Path, default=HOME / "sessions")
    parser.add_argument("--feeds", type=Path, default=FEEDS)
    parser.add_argument("--only", choices=["codex", "claude", "antigravity"],
                        help="Observe one provider only, using a separate local index")
    parser.add_argument("--claude-projects", type=Path,
                        default=Path(os.getenv("CLAUDE_CONFIG_DIR") or Path.home() / ".claude") / "projects")
    parser.add_argument("--antigravity-brain", type=Path, default=Path.home() / ".gemini" / "antigravity" / "brain")
    parser.add_argument("--antigravity-feeds", type=Path, default=Path.home() / ".swamhq" / "antigravity")
    parser.add_argument("--cache", type=Path, default=CACHE)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--project", help="Initial project folder name")
    parser.add_argument("--desktop", action="store_true", default=bool(getattr(sys, "frozen", False)),
                        help="Use the Windows desktop viewer (requires pywebview)")
    parser.add_argument("--on-top", action="store_true", help="Keep desktop viewer above other windows")
    parser.add_argument("--borderless", action="store_true", help="Use a frameless desktop window")
    args = parser.parse_args()
    try:
        serve(args)
    except (OSError, ImportError, RuntimeError) as e:
        message = ("SwamHQ is already open or the local port is in use.\n"
                   "Close the other viewer or choose a different --port."
                   if getattr(e, "winerror", None) == 10048 else f"Could not start viewer. {e}")
        if sys.stderr:
            print(message, file=sys.stderr)
        elif sys.platform == "win32":
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, message, "SwamHQ", 0x30)
        sys.exit(1)


if __name__ == "__main__":
    main()
