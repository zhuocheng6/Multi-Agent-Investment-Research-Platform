"""Local dashboard. The HTTP interface has no balance or allocation endpoint."""

import argparse
import errno
import json
import sys
from threading import Thread
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import webbrowser

if __package__:
    from .research.market import CURRENCIES, MarketError, get_market, validate_symbol
else:  # python app.py from a checkout
    from research.market import CURRENCIES, MarketError, get_market, validate_symbol

ROOT = Path(__file__).resolve().parent
ASSETS = {
    "/agents.mjs": ("agents.mjs", "text/javascript"),
    "/agents.css": ("agents.css", "text/css"),
    "/holdings.mjs": ("holdings.mjs", "text/javascript"),
    "/holdings.css": ("holdings.css", "text/css"),
    "/simulate.mjs": ("simulate.mjs", "text/javascript"),
    "/simulate.css": ("simulate.css", "text/css"),
    "/": ("index.html", "text/html"),
    "/style.css": ("style.css", "text/css"),
    "/app.mjs": ("app.mjs", "text/javascript"),
    "/plan.mjs": ("plan.mjs", "text/javascript"),
    "/presets.mjs": ("presets.mjs", "text/javascript"),
    "/market.mjs": ("market.mjs", "text/javascript"),
    "/chart.mjs": ("chart.mjs", "text/javascript"),
    "/mark.svg": ("mark.svg", "image/svg+xml"),
}


def research_report(symbol, demo):
    if __package__:
        from .research.agents import get_research
    else:
        from research.agents import get_research
    return get_research(symbol, demo=demo)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        # Leave local queries out of logs.
        pass

    def reply(self, status, body, media="application/json"):
        if media == "application/json":
            body = json.dumps(body, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", f"{media}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; "
                         "object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        host = f"127.0.0.1:{self.server.server_port}"
        if (not getattr(self.server, "desktop", False) or self.path != "/api/quit"
                or self.headers.get("Host") != host or self.headers.get("Origin") != "http://" + host
                or self.headers.get("X-Grove-Desktop") != "quit"):
            return self.reply(403, {"error": "Unsupported request."})
        self.reply(200, {"closed": True})
        Thread(target=self.server.shutdown, daemon=True).start()

    def do_GET(self):
        port = self.server.server_port
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return self.reply(403, {"error": "Open the local dashboard URL."})
        url = urlsplit(self.path)
        if url.path in ASSETS:
            name, media = ASSETS[url.path]
            try:
                content = (ROOT / "web" / name).read_bytes()
            except OSError:
                return self.reply(404, {"error": "Dashboard asset missing."})
            if url.path == "/" and getattr(self.server, "desktop", False):
                content = content.replace(b'id="quit" hidden', b'id="quit"')
            return self.reply(200, content, media)
        if url.path not in {"/api/market", "/api/research"}:
            return self.reply(404, {"error": "Unknown path."})
        if self.headers.get("Sec-Fetch-Site", "none") not in ("same-origin", "none"):
            return self.reply(403, {"error": "Use the local dashboard."})
        try:
            params = parse_qs(url.query, keep_blank_values=True, strict_parsing=True, max_num_fields=3)
            if any(len(v) != 1 for v in params.values()):
                raise ValueError
            if url.path == "/api/research":
                demo = params == {"demo": ["1"]}
                if not demo and set(params) != {"symbol"}:
                    raise ValueError
                symbol = "DEMO" if demo else validate_symbol(params["symbol"][0])
                try:
                    return self.reply(200, research_report(symbol, demo))
                except ValueError:
                    return self.reply(400, {"error": "Research requires a supported company ticker."})
                except Exception:
                    return self.reply(502, {"error": "Research unavailable. Please retry later."})
            currency = params.get("currency", [None])[0]
            if set(params) - {"symbol", "refresh", "currency"} or (currency is not None and currency not in CURRENCIES):
                raise ValueError
            symbol = validate_symbol(params.get("symbol", [""])[0])
            refresh = params.get("refresh", ["0"])[0]
            if refresh not in ("0", "1"):
                raise ValueError
        except ValueError:
            return self.reply(400, {"error": "Check the ticker and currency. Examples include AAPL and SAP.DE."})
        try:
            result = get_market(symbol, benchmark="VTI", refresh=refresh == "1",
                                **({"currency": currency} if currency else {}))
        except MarketError as exc:
            return self.reply(502, {"error": str(exc)})
        except Exception:
            return self.reply(502, {"error": "Market data unavailable. Try again later."})
        return self.reply(200, result)


def run(argv=None):
    parser = argparse.ArgumentParser(description="Run the Grove planner on this computer.")
    parser.add_argument("--port", type=int, default=8891, help="Local port (default 8891, 0 for automatic)")
    parser.add_argument("--open", action="store_true", help="Open your default browser")
    parser.add_argument("--container", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    desktop = getattr(sys, "frozen", False)
    address = "0.0.0.0" if args.container else "127.0.0.1"
    if not 0 <= args.port <= 65535:
        parser.error("--port must be between 0 and 65535")
    # Installed copies use yfinance's per-user cache, outside site-packages.
    if not __package__ and not args.container and not desktop:
        try:
            import yfinance as yf
            yf.set_tz_cache_location(str(ROOT / ".cache" / "yf"))
        except ImportError:
            print("Market data is offline. Install requirements.txt to enable it.")
    try:
        server = ThreadingHTTPServer((address, args.port), Handler)
    except OSError as exc:
        if args.container or exc.errno != errno.EADDRINUSE:
            raise
        print(f"Port {args.port} is busy. Choosing a free local port.")
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    with server:
        server.desktop = desktop
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"Dashboard running at {url}   Press Control-C to stop.", flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    run()
