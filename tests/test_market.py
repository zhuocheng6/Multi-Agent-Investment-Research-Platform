"""Market adapter tests always run offline."""

import sys
import unittest
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock, patch

from research import market


class MarketTests(unittest.TestCase):
    def setUp(self):
        market._cache.clear()
        self.addCleanup(market._cache.clear)
        self.now = datetime(2024, 5, 1, 20, 30, tzinfo=UTC)  # 16:30 New York
        self.clock = self.enterContext(patch.object(market, "_now", return_value=self.now))
        self.tickers = {s: self.ticker(s) for s in ("VTI", "SPY", "BRK-B")}
        self.factory = Mock(side_effect=self.tickers.__getitem__)
        self.enterContext(patch.dict(sys.modules, {"yfinance": SimpleNamespace(Ticker=self.factory)}))

    def ticker(self, symbol):
        rows = []
        for i in range(31):
            day = datetime(2024, 4, 1) + timedelta(days=i)
            if day.weekday() < 5:
                rows.append((day, 120 + i, 80 + i))
        frame = MagicMock(empty=False)
        frame.__getitem__.return_value.itertuples.return_value = rows
        return SimpleNamespace(
            history=Mock(return_value=frame),
            history_metadata={
                "symbol": symbol, "currency": "USD", "exchangeTimezoneName": "America/New_York",
                "instrumentType": "EQUITY" if symbol == "BRK-B" else "ETF",
                "exchangeName": "NYQ" if symbol == "BRK-B" else "PCX",
                "shortName": f"{symbol} example",
            },
        )

    def test_symbols_and_metadata(self):
        for invalid in (None, 5, "", "ABCDEF", "AAPL.X", "Ö", "123", "a b", "a-"):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                market.get_market(invalid)
        self.factory.assert_not_called()
        data = market.get_market(" brk-b ", "vti")
        self.assertEqual(data["symbol"], "BRK-B")
        self.assertEqual(data["name"], "BRK-B example")
        self.assertEqual(data["kind"], "EQUITY")
        self.assertEqual(data["benchmark"], "VTI")
        self.assertEqual(data["currency"], "USD")
        self.assertEqual(data["close"], 150)
        self.assertEqual(data["fetched_at"], self.now.isoformat())
        self.assertAlmostEqual(data["periods"]["1M"]["return"], 110 / 80 - 1)
        self.tickers["BRK-B"].history.assert_called_once_with(
            period="5y", auto_adjust=False, actions=False, timeout=8
        )

    def test_new_york_cutoff_invalidates_cache_and_self_benchmark_reuses_history(self):
        self.clock.return_value = self.now - timedelta(seconds=1)
        before = market.get_market("VTI", "VTI")
        self.assertEqual(before["as_of"], "2024-04-30")
        self.clock.return_value = self.now
        after = market.get_market("VTI", "VTI")
        self.assertEqual(after["as_of"], "2024-05-01")
        self.assertEqual(after["periods"]["1M"]["excess_return"], 0)
        self.assertEqual(self.factory.call_count, 2)

    def test_freshness_is_in_calendar_days(self):
        for age in (4, 5):
            self.clock.return_value = self.now + timedelta(days=age)
            result = market.get_market("VTI")
            self.assertEqual(result["stale"], age > 4)
            self.assertEqual(any("days old" in warning for warning in result["warnings"]), age > 4)

    def test_unverified_or_empty_history_is_rejected(self):
        ticker = self.tickers["VTI"]
        for key, value in (
            ("symbol", "VOO"), ("exchangeTimezoneName", "Asia/Tokyo"),
            ("instrumentType", "FUTURE"), ("currency", "CAD"), ("exchangeName", "TOR"),
        ):
            with patch.dict(ticker.history_metadata, {key: value}), self.assertRaises(market.MarketError):
                market.get_market("VTI")
        ticker.history.return_value.empty = True
        with self.assertRaises(market.MarketError):
            market.get_market("VTI")
        self.assertFalse(market._cache)

    def test_failure_is_sanitized_and_benchmark_is_optional(self):
        self.tickers["SPY"].history.side_effect = RuntimeError("sensitive")
        result = market.get_market("VTI")
        self.assertIsNone(result["periods"]["1M"]["benchmark_return"])
        self.assertNotIn("sensitive", str(result))
        self.assertIn("SPY", result["warnings"][0])
        with self.assertRaises(market.MarketError) as caught:
            market.get_market("SPY")
        self.assertNotIn("sensitive", str(caught.exception))

    def test_cache_expiry_refresh_and_eviction(self):
        with patch.object(market, "_CAPACITY", 2):
            market.get_market("VTI")
            self.clock.return_value += timedelta(minutes=14)
            market.get_market("VTI")
            self.assertEqual(self.factory.call_count, 2)
            self.clock.return_value += timedelta(minutes=1)
            market.get_market("VTI")
            self.assertEqual(self.factory.call_count, 4)
            market.get_market("VTI", refresh=True)
            self.assertEqual(self.factory.call_count, 6)
            market.get_market("BRK-B", "BRK-B")
            self.assertEqual(list(market._cache), ["SPY", "BRK-B"])
