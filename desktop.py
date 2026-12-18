"""Optional Windows shell. Exposes only the window's own display controls."""
import json
from pathlib import Path


def geometry(path):
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
        x, y, w, h = (int(saved[k]) for k in ("x", "y", "width", "height"))
        if 850 <= w <= 10000 and 520 <= h <= 8000:
            import ctypes
            from ctypes.wintypes import POINT
            if ctypes.windll.user32.MonitorFromPoint(POINT(x+w//2, y+30), 0):
                return {"x":x, "y":y, "width":w, "height":h}
    except (OSError, KeyError, ValueError, TypeError, OverflowError, AttributeError):
        pass
    return {"width":1440, "height":900}


def show(url, args, *, check=None):
    import webview
    cache = Path(args.cache)
    bounds = cache / "window.json"
    webview.settings["ALLOW_FILE_URLS"] = False
    webview.settings["OPEN_DEVTOOLS_IN_DEBUG"] = False
    window = webview.create_window(
        "SwamHQ", url, min_size=(850,520), **geometry(bounds),
        text_select=True, background_color="#0a0e1a", on_top=args.on_top,
        hidden=check is not None, frameless=args.borderless, easy_drag=False, focus=False,
    )

    def topmost(value):
        if type(value) is bool:
            window.on_top = value
        return window.on_top

    def fullscreen():
        window.toggle_fullscreen()

    def save_bounds():
        try:
            state = dict(x=window.x, y=window.y, width=window.width, height=window.height)
            if state["x"] > -30000 and state["width"] >= 850:
                bounds.write_text(json.dumps(state), encoding="utf-8")
        except (OSError, TypeError, RuntimeError):
            pass

    window.expose(topmost, fullscreen)
    if not check:
        window.events.closing += save_bounds
    webview.start(check, (window,) if check else (), gui="edgechromium", private_mode=False,
                  storage_path=str(cache / "browser"))
