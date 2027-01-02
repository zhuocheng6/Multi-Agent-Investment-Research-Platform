"""Offline fixtures for the research pipeline, including optional Ollama."""

import json
import os
import sys
import unittest
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from research import agents


NOW = datetime(2025, 10, 31, 22, tzinfo=UTC)


def article(title, url="https://example.org/story", stamp=NOW, symbol="ACME"):
    return {"content": {
        "title": title, "pubDate": stamp.isoformat(), "canonicalUrl": {"url": url},
        "finance": {"stockTickers": [{"symbol": symbol}]},
    }}


def rate_ticker(symbol):
    frame = MagicMock(empty=False)
    frame["Close"].items.return_value = [
        (NOW - timedelta(days=i), 4.25 - i/100)
        for i in range(28, -1, -1) if (NOW - timedelta(days=i)).weekday() < 5
    ]
    return SimpleNamespace(history=Mock(return_value=frame), history_metadata={"symbol": symbol})


def sections(report):
    return {s["key"]: s for s in report["sections"]}


class ResearchTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, GROVE_OLLAMA_MODEL=""))
        self.enterContext(patch.object(agents.market, "_now", return_value=NOW))
        self.history = {
            "symbol": "ACME", "kind": "EQUITY", "currency": "USD", "stale": False,
            "periods": {"1Y": {
                "start": "2024-10-31", "end": "2025-10-31", "return": 0.106499,
                "benchmark_return": 0.075, "volatility": 0.21345, "max_drawdown": -0.23005,
            }},
        }
        self.prices = self.enterContext(patch.object(agents.market, "get_market", return_value=self.history))
        self.info = {
            "symbol": "ACME", "quoteType": "EQUITY", "currency": "USD", "exchange": "NMS",
            "financialCurrency": "USD", "regularMarketTime": NOW.timestamp(),
            "mostRecentQuarter": (NOW - timedelta(days=31)).timestamp(), "revenueGrowth": 0.10,
            "profitMargins": 0.20, "operatingCashflow": -1_000_000,
            "trailingPE": 20, "priceToBook": 3, "priceToSalesTrailing12Months": 4,
        }
        self.company = SimpleNamespace(info=self.info, get_news=Mock(return_value=[article("Results")]))
        self.tickers = {"ACME": self.company, "^TNX": rate_ticker("^TNX"), "^IRX": rate_ticker("^IRX")}
        self.factory = Mock(side_effect=self.tickers.__getitem__)
        self.enterContext(patch.dict(sys.modules, {"yfinance": SimpleNamespace(Ticker=self.factory)}))
        self.connection = self.enterContext(patch.object(agents, "HTTPConnection"))

    def check_refs(self, report):
        json.dumps(report, allow_nan=False)
        known = set()
        for section in report["sections"]:
            refs = {item["id"] for item in section["evidence"]}
            self.assertEqual(len(refs), len(section["evidence"]))
            self.assertFalse(known & refs)
            known |= refs
            for item in section["evidence"]:
                self.assertTrue(item["period"] and item["basis"])
                if report["demo"]:
                    self.assertIsNone(item["url"])
                else:
                    self.assertTrue(item["url"].startswith("https://"))
            for finding in section["findings"]:
                self.assertTrue(finding["refs"])
                self.assertTrue(set(finding["refs"]) <= refs)
        for item in report["summary"]["items"]:
            self.assertTrue(item["refs"])
            self.assertTrue(set(item["refs"]) <= known)

    def test_example_is_labeled_and_makes_no_calls_even_with_a_model(self):
        os.environ["GROVE_OLLAMA_MODEL"] = "local"
        sample = agents.get_research("ACME", demo=True)
        self.assertEqual(sample, agents.get_research("", demo=True))
        self.assertTrue(sample["demo"])
        self.assertEqual(sample["symbol"], "DEMO")
        self.assertEqual(len(sample["sections"]), 5)
        self.check_refs(sample)
        for mock in (self.prices, self.factory, self.connection):
            mock.assert_not_called()

    def test_us_equities_only_and_invalid_flags_make_no_requests(self):
        for symbol in ("", "SAP.DE", "7203.T", "^TNX", "BAD/NAME", None):
            with self.assertRaises(ValueError):
                agents.get_research(symbol)
        with self.assertRaises(ValueError):
            agents.get_research("ACME", demo="1")
        self.prices.assert_not_called()
        self.factory.assert_not_called()

    def test_all_sources_and_traceable_calculations(self):
        report = agents.get_research(" acme ")
        self.check_refs(report)
        self.prices.assert_called_once_with("ACME", benchmark="VTI")
        self.connection.assert_not_called()
        checks = sections(report)
        self.assertEqual(set(checks), {"fundamentals", "valuation", "risk", "macro", "news"})
        self.assertTrue(all(s["status"] == "available" for s in checks.values()))
        values = {i["id"]: i["value"] for s in checks.values() for i in s["evidence"]}
        self.assertEqual(values["R1"], -0.23005)
        self.assertEqual(values["R2"], 0.21345)
        self.assertEqual(values["R4"], 0.075)
        self.assertAlmostEqual(values["M1a"], 28)
        self.assertIn("5.0%", checks["valuation"]["findings"][0]["text"])
        self.assertEqual(checks["fundamentals"]["findings"][-1]["refs"], ["F3", "F2"])
        self.assertEqual(report["summary"]["mode"], "rules")

    def test_independent_failures_are_sanitized(self):
        self.prices.side_effect = RuntimeError("private detail")
        self.tickers["^TNX"].history.side_effect = TimeoutError("private detail")
        self.company.get_news.side_effect = RuntimeError("private detail")
        report = agents.get_research("ACME")
        self.check_refs(report)
        checks = sections(report)
        self.assertNotIn("private detail", json.dumps(report))
        self.assertEqual(checks["fundamentals"]["status"], "available")
        self.assertEqual(checks["macro"]["status"], "partial")
        for key in ("news", "risk"):
            self.assertEqual(checks[key]["status"], "unavailable")
            self.assertTrue(checks[key]["warnings"])
            self.assertEqual(checks[key]["findings"], [])

    def test_no_provider_returns_no_synthetic_evidence(self):
        with patch.dict(sys.modules, {"yfinance": None}):
            report = agents.get_research("ACME")
        self.assertFalse(report["demo"])
        self.assertTrue(report["warnings"])
        self.assertFalse(report["summary"]["items"])
        self.assertTrue(all(not s["evidence"] for s in report["sections"]))

    def test_foreign_financial_currency_withholds_dollar_metrics_and_ratios(self):
        self.info["financialCurrency"] = "EUR"
        report = agents.get_research("ACME")
        self.assertIn("EUR", " ".join(report["warnings"]))
        checks = sections(report)
        self.assertEqual([item["id"] for item in checks["fundamentals"]["evidence"]], ["F1", "F2"])
        self.assertFalse(checks["valuation"]["evidence"])
        self.assertEqual(checks["risk"]["status"], "available")

    def test_unverified_identity_drops_company_evidence_and_news(self):
        self.info["symbol"] = "OTHER"
        self.history["kind"] = "ETF"
        report = agents.get_research("ACME")
        self.assertTrue(report["warnings"])
        self.assertEqual([s["key"] for s in report["sections"] if s["evidence"]], ["macro"])
        self.assertEqual(report["summary"]["items"], [])

    def test_zero_is_distinct_from_missing_and_nonfinite_values(self):
        self.info.update(revenueGrowth=0, profitMargins=float("nan"), operatingCashflow=True,
                         trailingPE=-1, priceToBook=float("inf"))
        self.history["periods"]["1Y"]["benchmark_return"] = None
        report = agents.get_research("ACME")
        self.check_refs(report)
        checks = sections(report)
        self.assertEqual([i["value"] for i in checks["fundamentals"]["evidence"]], [0])
        self.assertEqual([i["id"] for i in checks["valuation"]["evidence"]], ["V2"])
        self.assertEqual([i["id"] for i in checks["risk"]["evidence"]], ["R1", "R2", "R3"])

    def test_stale_data_and_unconfirmed_rates_are_not_presented_as_current(self):
        self.history["stale"] = True
        self.info["mostRecentQuarter"] = (NOW - timedelta(days=201)).timestamp()
        self.info["regularMarketTime"] = (NOW - timedelta(days=6)).timestamp()
        self.tickers["^TNX"].history_metadata["symbol"] = "OTHER"
        self.tickers["^IRX"].history.return_value["Close"].items.return_value = [
            (NOW - timedelta(days=7), 4.0), (NOW, float("nan")),
        ]
        report = agents.get_research("ACME")
        self.assertEqual([s["key"] for s in report["sections"] if s["evidence"]], ["news"])

    def test_news_requires_valid_links_recent_dates_and_matching_tags(self):
        self.company.get_news.return_value = [
            None, {}, article("Unsafe", "javascript:alert(1)"), article("Local", "https://127.0.0.1/"),
            article("Spoof", "https://example.com@other.example/"), article("Unrelated", symbol="NO"),
            article("Old", stamp=NOW - timedelta(days=31)), article("Early", stamp=NOW + timedelta(days=1)),
            article("Valid", stamp=NOW - timedelta(days=1)), article("valid", "https://example.org/second"),
            article("Duplicate", "https://example.org/second", stamp=NOW - timedelta(hours=1)),
        ]
        news = sections(agents.get_research("ACME"))["news"]
        self.assertEqual([item["label"] for item in news["evidence"]], ["valid"])
        self.assertEqual(news["evidence"][0]["period"], "2025-10-31")

    def test_local_model_only_selects_cited_findings(self):
        os.environ["GROVE_OLLAMA_MODEL"] = "test:1b"
        result = {"done": True, "response": json.dumps({"ids": ["R3", "V1", "F2"]})}
        with patch.object(agents, "_ollama_post", side_effect=[{"model_info": {"a": 1}}, result]) as send:
            report = agents.get_research("ACME")
        self.check_refs(report)
        self.assertEqual(report["summary"]["mode"], "ollama")
        self.assertEqual(report["summary"]["items"][0]["refs"], ["R3", "R4"])
        prompt = send.call_args.args[1]["prompt"]
        self.assertNotIn("Results", prompt)
        self.assertNotIn("ACME", prompt)

    def test_invalid_or_unavailable_model_preserves_the_rules_summary(self):
        fallback = agents.get_research("ACME")["summary"]["items"]
        os.environ["GROVE_OLLAMA_MODEL"] = "test"
        for reply in ({"ids": ["N1", "X1", "R1"]}, {"ids": ["R3", "R1", "M1"]},
                      {"ids": ["F2"]}, {"ids": ["F1", "R3", "M1"], "extra": "fabrication"}):
            result = {"done": True, "response": json.dumps(reply)}
            with patch.object(agents, "_ollama_post", side_effect=[{"model_info": {"a": 1}}, result]):
                self.assertEqual(agents.get_research("ACME")["summary"], {"mode":"fallback", "items":fallback})
        with patch.object(agents, "_ollama_post", side_effect=TimeoutError()):
            self.assertEqual(agents.get_research("ACME")["summary"]["items"], fallback)
        os.environ["GROVE_OLLAMA_MODEL"] = "test:cloud"
        self.assertEqual(agents.get_research("ACME")["summary"]["mode"], "fallback")
        self.connection.assert_not_called()

    def test_no_remote_model_redirect_or_oversized_reply(self):
        with patch.object(agents, "_ollama_post", return_value={"remote_host":"host"}) as send:
            with self.assertRaises(ValueError):
                agents._rank("test", {"F1": "A finding"}, 1)
            send.assert_called_once_with("/api/show", {"model":"test"})
        connection = self.connection.return_value
        response = connection.getresponse.return_value
        for status, body in ((302, b"{}"), (200, b" " * 16385)):
            response.status = status
            response.read.return_value = body
            with self.assertRaises(ValueError):
                agents._ollama_post("/api/generate", {})
            self.connection.assert_called_with("127.0.0.1", 11434, timeout=8)
        self.assertEqual(connection.close.call_count, 2)
