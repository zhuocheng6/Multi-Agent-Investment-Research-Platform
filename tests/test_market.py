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

    def listing(self, symbol, exchange, timezone, currency, kind="EQUITY"):
        ticker = self.tickers[symbol] = self.ticker(symbol)
        ticker.history_metadata.update(exchangeName=exchange, exchangeTimezoneName=timezone,
                                       currency=currency, instrumentType=kind)
        return ticker

    def fx(self, currency, first, last):
        ticker = self.listing(currency + "USD=X", "CCY", "Europe/London", "USD", "CURRENCY")
        series = ticker.history.return_value.__getitem__.return_value.itertuples
        # Exchange rates come from Close. A provider adjustment must not affect conversion.
        series.return_value = [(day, first if day.month == 4 else last, 9999.0)
                               for day, _, _ in series.return_value]
        return ticker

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
            period="11y", auto_adjust=False, actions=False, timeout=8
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

    def test_international_symbols_and_display_units_are_allowlisted(self):
        for symbol in ("SHOP.TO", "VOD.L", "SAP.DE", "OR.PA", "BHP.AX", "7203.T", "0700.HK", "INFY.NS"):
            with self.subTest(symbol=symbol):
                self.assertEqual(market.validate_symbol(" " + symbol.lower() + " "), symbol)
        for invalid in ("A.DE.L", ".L", "-ABC.L", "XYZ.AS", "1234567890123.T", "EURUSD=X", "A B.DE"):
            with self.subTest(symbol=invalid), self.assertRaises(ValueError):
                market.get_market(invalid)
        for currency in ("GBp", "usd", "BTC", ""):
            with self.subTest(currency=currency), self.assertRaises(ValueError):
                market.get_market("VTI", currency=currency)
        self.factory.assert_not_called()

    def test_london_quote_units_normalize_both_price_series_once(self):
        self.clock.return_value = self.now + timedelta(days=1)
        for symbol, currency, divisor in (("A.L", "GBp", 100), ("B.L", "GBX", 100), ("C.L", "GBP", 1)):
            with self.subTest(currency=currency):
                self.listing(symbol, "LSE", "Europe/London", currency)
                data = market.get_market(symbol, symbol)
                self.assertEqual(data["currency"], "GBP")
                self.assertEqual(data["native_currency"], "GBP")
                self.assertEqual(data["native_close"], 150 / divisor)
                self.assertEqual(data["close"], 150 / divisor)
                # Weekdays only, from April 4 to May 1 inclusive.
                self.assertAlmostEqual(data["sma20"], 96.7 / divisor)
                self.assertAlmostEqual(data["periods"]["1M"]["return"], 110 / 80 - 1)
                self.assertEqual(data["fx_dates"], {})

    def test_exchange_timezone_currency_and_instrument_must_match_listing_and_fx(self):
        london = self.listing("VOD.L", "LSE", "Europe/London", "GBp")
        toronto = self.listing("SHOP.TO", "TOR", "America/Toronto", "CAD")
        fx = self.fx("GBP", 1.20, 1.25)
        for ticker, key, invalid in (
            (london, "currency", "USD"), (london, "exchangeName", "NYQ"),
            (london, "exchangeTimezoneName", "America/New_York"), (london, "symbol", "VOD"),
            (toronto, "currency", "GBp"), (fx, "currency", "GBP"), (fx, "symbol", "USDGBP=X"),
            (fx, "instrumentType", "ETF"), (fx, "exchangeName", "LSE"),
        ):
            symbol = "SHOP.TO" if ticker is toronto else "VOD.L"
            with self.subTest(key=key, invalid=invalid), patch.dict(ticker.history_metadata, {key:invalid}):
                with self.assertRaises(market.MarketError):
                    market.get_market(symbol, symbol, currency="USD", refresh=True)

    def test_local_midnight_expires_london_prices_and_rates_before_ttl(self):
        london = self.listing("VOD.L", "LSE", "Europe/London", "GBp")
        self.listing("7203.T", "JPX", "Asia/Tokyo", "JPY")
        fx = self.fx("GBP", 1.20, 1.25)
        # Tokyo has already reached May 2 while London is still on May 1.
        self.clock.return_value = datetime(2024, 5, 1, 22, 59, tzinfo=UTC)
        self.assertEqual(market.get_market("7203.T", "7203.T")["as_of"], "2024-05-01")
        before = market.get_market("VOD.L", "VOD.L", currency="USD")
        self.assertEqual(before["as_of"], "2024-04-30")
        self.assertEqual(before["fx_dates"], {"GBPUSD=X":"2024-04-30"})
        self.clock.return_value += timedelta(minutes=1)
        after = market.get_market("VOD.L", "VOD.L", currency="USD")
        self.assertEqual(after["as_of"], "2024-05-01")
        self.assertEqual(after["fx_dates"], {"GBPUSD=X":"2024-05-01"})
        self.assertEqual(london.history.call_count, 2)
        self.assertEqual(fx.history.call_count, 2)

    def test_conversion_uses_only_prior_or_same_day_rates_at_most_four_days_old(self):
        self.clock.return_value = datetime(2024, 5, 8, tzinfo=UTC)
        fx = self.fx("GBP", 1.2, 1.5)
        series = fx.history.return_value.__getitem__.return_value.itertuples
        series.return_value = [
            (datetime(2024, 4, 29), 1.2, 95), (datetime(2024, 4, 30), float("nan"), 95),
            (datetime(2024, 5, 1), 0, 95), (datetime(2024, 5, 2), -1, 95),
            (datetime(2024, 5, 7), 1.5, 95),
        ]
        dates = ("2024-04-26", "2024-04-29", "2024-04-30", "2024-05-03")
        rows = [{"date": day, "close": 100, "adj_close": 75} for day in dates]
        stock = market._History("Example", "EQUITY", rows, self.now, "GBP", "Europe/London")
        converted, used = market._convert(stock, "USD", False)
        self.assertEqual([row["date"] for row in converted], list(dates[1:]))
        self.assertEqual(used, {"GBPUSD=X":"2024-04-29"})
        self.assertEqual(converted[-1]["close"], 120)
        self.assertEqual(converted[-1]["adj_close"], 90)
        # A later quote cannot rescue the terminal row after the four-day window.
        rows.append({"date":"2024-05-06", "close":100, "adj_close":75})
        with self.assertRaises(market.MarketError):
            market._convert(stock, "USD", False)

    def test_cross_rates_use_usd_bridge_and_reuse_the_cache(self):
        self.clock.return_value = self.now + timedelta(days=1)
        stock = self.listing("SHOP.TO", "TOR", "America/Toronto", "CAD")
        cad = self.fx("CAD", 0.70, 0.75)
        eur = self.fx("EUR", 1.10, 1.25)
        for refresh in (False, False, True):
            result = market.get_market("SHOP.TO", "SHOP.TO", currency="EUR", refresh=refresh)
            self.assertEqual(result["native_currency"], "CAD")
            self.assertEqual(result["currency"], "EUR")
            self.assertEqual(result["native_close"], 150)
            self.assertAlmostEqual(result["close"], 150 * 0.75 / 1.25)
            self.assertEqual(result["fx_dates"], {"CADUSD=X":"2024-05-01", "EURUSD=X":"2024-05-01"})
            expected = (110 * 0.75 / 1.25) / (80 * 0.70 / 1.10) - 1
            self.assertAlmostEqual(result["periods"]["1M"]["return"], expected)
            self.assertAlmostEqual(result["periods"]["1M"]["excess_return"], 0)
            for ticker in (stock, cad, eur):
                self.assertEqual(ticker.history.call_count, 2 if refresh else 1)

    def test_benchmark_requires_matching_units_or_explicit_conversion(self):
        self.clock.return_value = self.now + timedelta(days=1)
        self.listing("VOD.L", "LSE", "Europe/London", "GBp")
        fx = self.fx("GBP", 1.2, 1.5)
        native = market.get_market("VOD.L", "VTI")
        self.assertIsNone(native["periods"]["1M"]["benchmark_return"])
        self.assertIsNone(native["periods"]["1M"]["excess_return"])
        self.assertIn("currencies", native["warnings"][0])
        fx.history.assert_not_called()
        pounds = market.get_market("VOD.L", "VTI", currency="GBP")["periods"]["1M"]
        comparison = (110 / 1.5) / (80 / 1.2) - 1
        self.assertAlmostEqual(pounds["benchmark_return"], comparison)
        self.assertAlmostEqual(pounds["excess_return"], 110 / 80 - 1 - comparison)

    def test_refresh_requests_new_rates_even_when_only_benchmark_needs_fx(self):
        self.clock.return_value = self.now + timedelta(days=1)
        self.listing("VOD.L", "LSE", "Europe/London", "GBP")
        self.fx("GBP", 1.25, 1.25)
        first = market.get_market("VTI", "VOD.L", currency="USD")
        self.assertAlmostEqual(first["periods"]["1M"]["excess_return"], 0)
        self.fx("GBP", 1.25, 1.50)
        fresh = market.get_market("VTI", "VOD.L", currency="USD", refresh=True)
        self.assertAlmostEqual(fresh["periods"]["1M"]["benchmark_return"], (110 * 1.50) / (80 * 1.25) - 1)

    def test_stale_benchmark_fx_omits_comparison_without_losing_primary_history(self):
        self.clock.return_value = self.now + timedelta(days=1)
        self.listing("VOD.L", "LSE", "Europe/London", "GBP")
        fx = self.fx("GBP", 1.25, 1.50)
        series = fx.history.return_value.__getitem__.return_value.itertuples
        series.return_value = [(datetime(2024, 4, 26), 1.25, 1.25)]  # Five days before May 1.
        result = market.get_market("VTI", "VOD.L", currency="USD")
        self.assertAlmostEqual(result["periods"]["1M"]["return"], 110 / 80 - 1)
        self.assertIsNone(result["periods"]["1M"]["benchmark_return"])
        self.assertIsNone(result["periods"]["1M"]["excess_return"])
        self.assertIn("VOD.L", result["warnings"][0])
        with self.assertRaises(market.MarketError):
            market.get_market("VOD.L", "VTI", currency="USD")
