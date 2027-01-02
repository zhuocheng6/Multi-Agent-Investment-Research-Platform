"""Standalone launcher. The user's default browser hosts the application UI."""
import json
import multiprocessing
from pathlib import Path
import sys
import threading
from urllib.request import urlopen

from app import ASSETS, Handler, ThreadingHTTPServer, run


def smoke_test(result):
    """Run inside the frozen application without a display, account or internet."""
    import yfinance
    from zoneinfo import ZoneInfo

    for tz in ("Asia/Tokyo", "America/New_York", "Europe/Berlin"):
        ZoneInfo(tz)
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        server.desktop = True
        base = f"http://127.0.0.1:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            for path in ASSETS:
                with urlopen(base + path, timeout=10) as response:
                    content = response.read()
                    if not content or (path == "/" and b'id="quit" hidden' in content):
                        raise RuntimeError(f"Bad bundled asset {path}")
            with urlopen(base + "/api/research?demo=1", timeout=10) as response:
                report = json.load(response)
                if not report["demo"] or len(report["sections"]) != 5:
                    raise RuntimeError("Missing research modules")
        finally:
            server.shutdown()
            thread.join()
    Path(result).write_text(f"{len(ASSETS)} assets, demo and yfinance {yfinance.__version__} OK")


if __name__ == "__main__":
    multiprocessing.freeze_support()
    if len(sys.argv) == 3 and sys.argv[1] == "--smoke-test":
        smoke_test(sys.argv[2])
    else:
        run(["--open"])
