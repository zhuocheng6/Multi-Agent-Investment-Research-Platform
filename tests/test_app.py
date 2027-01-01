"""Exercise the request handler with in-memory HTTP messages and no network."""

from http.client import HTTPResponse
from io import BytesIO
import json
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import app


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
        with patch.object(Path, "read_bytes", autospec=True, return_value=b"asset") as read:
            for path, (filename, media) in app.ASSETS.items():
                with self.subTest(path=path):
                    response, body = self.get(path)
                    read.assert_called_with(app.ROOT / "web" / filename)
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.headers.get_content_type(), media)
                    self.assertEqual(body, b"asset")
        self.provider.assert_not_called()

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
