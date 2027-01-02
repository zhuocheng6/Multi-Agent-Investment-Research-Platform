"""Exercise the request handler with in-memory HTTP messages and no network."""

from http.client import HTTPResponse
from io import BytesIO, StringIO
import json
from pathlib import Path
import sys
import tomllib
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import app


class LauncherTests(unittest.TestCase):
    def test_distribution_includes_the_served_assets(self):
        config = tomllib.loads((app.ROOT / "pyproject.toml").read_text(encoding="utf-8"))
        packages = config["tool"]["setuptools"]["package-data"]
        served = {f"web/{filename}" for filename, _ in app.ASSETS.values()}
        self.assertEqual(set(packages["grove_planner"]), served)

    def test_installed_cli_opens_the_bound_port_and_uses_the_user_cache(self):
        provider = Mock()
        self.enterContext(patch.dict(sys.modules, {"yfinance": provider}))
        self.enterContext(patch.object(app, "__package__", "grove_planner"))
        self.enterContext(patch("sys.stdout", new=StringIO()))
        server = self.enterContext(patch.object(app, "ThreadingHTTPServer"))
        browser = self.enterContext(patch.object(app.webbrowser, "open"))
        server.return_value.server_port = 54321
        app.run(["--port", "0", "--open"])
        server.assert_called_once_with(("127.0.0.1", 0), app.Handler)
        browser.assert_called_once_with("http://127.0.0.1:54321/")
        server.return_value.serve_forever.assert_called_once()
        provider.set_tz_cache_location.assert_not_called()

    def test_invalid_port_is_rejected_before_startup(self):
        server = self.enterContext(patch.object(app, "ThreadingHTTPServer"))
        self.enterContext(patch("sys.stderr", new=StringIO()))
        for port in ("-1", "65536", "oops"):
            with self.subTest(port=port), self.assertRaises(SystemExit) as error:
                app.run(["--port", port])
            self.assertEqual(error.exception.code, 2)
        server.assert_not_called()


class DashboardTests(unittest.TestCase):
    def setUp(self):
        self.provider = self.enterContext(patch.object(app, "get_market", return_value={"close": 75}))

    def get(self, path, host="127.0.0.1:8765", site="same-origin"):
        request = f"GET {path} HTTP/1.1\r\nHost: {host}\r\nSec-Fetch-Site: {site}\r\n\r\n"
        output = BytesIO()
        socket = SimpleNamespace(
            makefile=lambda *_: BytesIO(request.encode("ascii")), sendall=output.write
        )
        app.Handler(socket, ("127.0.0.1", 12345), SimpleNamespace(server_port=8765))
        response = HTTPResponse(SimpleNamespace(makefile=lambda *_: BytesIO(output.getvalue())))
        response.begin()
        body = response.read()
        self.assertEqual(int(response.getheader("Content-Length")), len(body))
        self.assertEqual(response.getheader("Cache-Control"), "no-store")
        self.assertEqual(response.getheader("Referrer-Policy"), "no-referrer")
        self.assertEqual(response.getheader("Cross-Origin-Resource-Policy"), "same-origin")
        return response, body

    def test_assets_are_served_with_their_declared_media_types(self):
        for path, (filename, media) in app.ASSETS.items():
            with self.subTest(path=path):
                response, body = self.get(path)
                self.assertEqual(response.status, 200)
                self.assertEqual(response.headers.get_content_type(), media)
                self.assertEqual(body, (app.ROOT / "web" / filename).read_bytes())
        self.provider.assert_not_called()

    def test_missing_asset_returns_an_error_without_local_paths(self):
        with patch.object(Path, "read_bytes", side_effect=FileNotFoundError("private")):
            response, body = self.get("/")
        self.assertEqual(response.status, 404)
        self.assertNotIn(b"private", body)

    def test_unknown_paths_and_private_plan_data_have_no_route(self):
        for path in ("/api/plan", "/api/holdings", "/api/balances", "/app.py", "/unknown"):
            with self.subTest(path=path):
                response, body = self.get(path)
                self.assertEqual(response.status, 404)
                self.assertIn("error", json.loads(body))
        self.provider.assert_not_called()

    def test_foreign_host_and_cross_site_requests_are_refused(self):
        for options in ({"host": "example.org"}, {"host": "localhost:123"}, {"site": "cross-site"}):
            with self.subTest(options=options):
                response, _ = self.get("/api/market?symbol=AAPL", **options)
                self.assertEqual(response.status, 403)
        self.provider.assert_not_called()

    def test_market_query_normalization_and_refresh(self):
        for suffix, refresh in (("", False), ("&refresh=0", False), ("&refresh=1", True)):
            response, body = self.get("/api/market?symbol=brk-b" + suffix, host="localhost:8765")
            self.assertEqual(response.status, 200)
            self.assertEqual(response.headers.get_content_type(), "application/json")
            self.assertEqual(json.loads(body), {"close": 75})
            self.provider.assert_called_with("BRK-B", benchmark="VTI", refresh=refresh)

    def test_malformed_or_extra_query_fields_never_reach_the_provider(self):
        for query in (
            "", "symbol", "symbol=", "symbol=BAD%20TICKER", "refresh=1",
            "symbol=A&refresh=true", "symbol=A&refresh=", "symbol=A&symbol=B",
            "symbol=A&refresh=1&refresh=0", "symbol=A&amount=1234",
            "symbol=A&benchmark=SPY", "symbol=A&a=b&c=d&e=f",
        ):
            with self.subTest(query=query):
                response, body = self.get("/api/market?" + query)
                self.assertEqual(response.status, 400)
                self.assertIn("error", json.loads(body))
        self.provider.assert_not_called()

    def test_only_user_facing_provider_errors_are_forwarded(self):
        self.provider.side_effect = [app.MarketError("Missing prices."), RuntimeError("private")]
        response, body = self.get("/api/market?symbol=AAPL")
        self.assertEqual(response.status, 502)
        self.assertEqual(json.loads(body), {"error": "Missing prices."})
        response, body = self.get("/api/market?symbol=AAPL")
        self.assertEqual(response.status, 502)
        self.assertIn("error", json.loads(body))
        self.assertNotIn(b"private", body)

    def test_international_market_query(self):
        self.assertEqual(self.get("/api/market?symbol=vod.l&currency=GBP&refresh=1")[0].status, 200)
        self.provider.assert_called_once_with("VOD.L", benchmark="VTI", currency="GBP", refresh=True)
        for currency in ("", "GBP&currency=JPY", "xyz", "CNY"):
            self.assertEqual(self.get("/api/market?symbol=A&currency=" + currency)[0].status, 400)
        self.provider.assert_called_once()

    def test_demo_report_and_live_query_are_separate(self):
        status, data = self.get("/api/research?demo=1")
        self.assertEqual(status.status, 200)
        self.assertTrue(json.loads(data)["demo"])
        self.assertEqual(len(json.loads(data)["sections"]), 5)
        with patch.object(app, "research_report", return_value={"demo": False}) as report:
            for query in ("", "demo=0", "symbol=IBM&demo=1", "symbol=IBM&amount=10", "symbol=a&symbol=b"):
                self.assertEqual(self.get("/api/research?" + query)[0].status, 400)
            self.assertEqual(self.get("/api/research?symbol=IBM", site="cross-site")[0].status, 403)
            report.assert_not_called()
            self.assertEqual(self.get("/api/research?symbol=ibm")[0].status, 200)
            report.assert_called_once_with("IBM", False)
            report.side_effect = RuntimeError("private")
            status, data = self.get("/api/research?symbol=IBM")
            self.assertEqual(status.status, 502)
            self.assertNotIn(b"private", data)

    def test_desktop_quit_needs_local_origin_and_custom_header(self):
        for desktop, origin, value, allowed in (
            (False, "http://127.0.0.1:8765", "quit", False),
            (True, "https://example.org", "quit", False),
            (True, "http://127.0.0.1:8765", "", False),
            (True, "http://127.0.0.1:8765", "quit", True),
        ):
            request = ("POST /api/quit HTTP/1.1\r\nHost: 127.0.0.1:8765\r\n"
                       f"Origin: {origin}\r\nX-Grove-Desktop: {value}\r\n\r\n")
            out = BytesIO()
            socket = SimpleNamespace(makefile=lambda *_: BytesIO(request.encode()), sendall=out.write)
            server = SimpleNamespace(server_port=8765, desktop=desktop, shutdown=Mock())
            with patch.object(app, "Thread") as thread:
                app.Handler(socket, ("127.0.0.1", 12345), server)
                self.assertIn(b"200 OK" if allowed else b"403 Forbidden", out.getvalue())
                self.assertEqual(thread.return_value.start.called, allowed)
