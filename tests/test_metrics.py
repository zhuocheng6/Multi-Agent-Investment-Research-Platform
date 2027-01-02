import json
import math
import unittest
from datetime import date, timedelta

from research.metrics import analyze_prices


def weekdays(start="2024-04-01", end="2024-05-01"):
    day = date.fromisoformat(start)
    rows = []
    while day <= date.fromisoformat(end):
        if day.weekday() < 5:
            rows.append({"date": day.isoformat(), "close": 110, "adj_close": 100})
        day += timedelta(days=1)
    return rows


class PriceTests(unittest.TestCase):
    def test_adjusted_returns_drawdown_and_benchmark(self):
        rows, benchmark = weekdays(), weekdays()
        rows[1]["adj_close"] = 125
        rows[-1]["adj_close"] = 115
        benchmark[-1]["adj_close"] = 108
        result = analyze_prices(rows, benchmark)
        json.dumps(result, allow_nan=False)
        self.assertEqual(result["close"], 110)
        self.assertEqual(result["as_of"], "2024-05-01")
        self.assertEqual(result["sessions"], 23)
        self.assertEqual(result["sma20"], 100.75)
        self.assertIsNone(result["sma50"])
        month = result["periods"]["1M"]
        self.assertAlmostEqual(month["return"], 0.15)
        self.assertAlmostEqual(month["benchmark_return"], 0.08)
        self.assertAlmostEqual(month["excess_return"], 0.07)
        self.assertAlmostEqual(month["max_drawdown"], -0.2)
        self.assertEqual(month["series"][0], {"date": "2024-04-01", "value": 100, "benchmark": 100})
        self.assertAlmostEqual(month["series"][-1]["value"], 115)
        self.assertAlmostEqual(month["series"][-1]["benchmark"], 108)
        # Of 22 simple returns, only +25%, -20%, +15% are nonzero.
        variance = (0.25**2 + 0.20**2 + 0.15**2 - 0.20**2 / 22) / 21
        self.assertAlmostEqual(month["volatility"], math.sqrt(252 * variance))

    def test_calendar_windows_leap_day_and_weekend(self):
        periods = analyze_prices(weekdays("2021-01-01", "2024-02-29"))["periods"]
        self.assertEqual(periods["3Y"]["start"], "2021-02-26")
        self.assertEqual(periods["1Y"]["start"], "2023-02-28")
        self.assertEqual(periods["3M"]["start"], "2023-11-29")
        self.assertEqual(periods["1M"]["start"], "2024-01-29")
        self.assertEqual(periods["1M"]["end"], "2024-02-29")

    def test_missing_short_sparse_or_interrupted_history(self):
        self.assertIsNone(analyze_prices(weekdays()[1:])["periods"]["1M"])
        self.assertIsNone(analyze_prices(weekdays())["periods"]["3M"])
        self.assertIsNone(analyze_prices(weekdays()[::2])["periods"]["1M"])
        rows = weekdays("2023-01-01", "2024-05-01")
        result = analyze_prices(rows[:-11] + rows[-4:])
        self.assertTrue(all(period is None for period in result["periods"].values()))
        self.assertIsNone(result["sma20"])
        self.assertIsNone(result["sma50"])
        self.assertIsNone(result["rsi14"])

    def test_wilder_smoothing_and_flat_or_one_way_history(self):
        rows = weekdays()
        self.assertIsNone(analyze_prices(rows[:14])["rsi14"])
        flat = analyze_prices(rows)
        self.assertEqual(flat["rsi14"], 50)
        self.assertEqual(flat["periods"]["1M"]["volatility"], 0)
        self.assertEqual(flat["periods"]["1M"]["max_drawdown"], 0)
        for i, row in enumerate(rows):
            row["adj_close"] = 100 + i
        self.assertEqual(analyze_prices(rows[:15])["rsi14"], 100)
        rows[15]["adj_close"] = 101  # 14 gains of 1 followed by a loss of 13.
        self.assertAlmostEqual(analyze_prices(rows[:16])["rsi14"], 50)
        for i, row in enumerate(rows):
            row["adj_close"] = 100 - i
        self.assertEqual(analyze_prices(rows)["rsi14"], 0)

    def test_benchmark_does_not_shift_or_fill(self):
        rows = weekdays()
        for benchmark in (None, [], [{}], rows[1:], rows[:-1], rows[::2], rows[::-1]):
            month = analyze_prices(rows, benchmark)["periods"]["1M"]
            self.assertEqual(month["return"], 0)
            self.assertIsNone(month["benchmark_return"])
            self.assertIsNone(month["excess_return"])
            self.assertTrue(all(point["benchmark"] is None for point in month["series"]))
        benchmark = weekdays()
        del benchmark[4]
        month = analyze_prices(rows, benchmark)["periods"]["1M"]
        self.assertIsNone(month["series"][4]["benchmark"])
        self.assertEqual(month["series"][5]["benchmark"], 100)
        self.assertEqual(month["benchmark_return"], 0)

    def test_invalid_security_raises(self):
        rows = weekdays()
        invalid = [[], [{}], rows[::-1], rows + [rows[-1]]]
        for field in ("close", "adj_close"):
            for value in (None, "3", False, True, -1, 0, math.nan, math.inf):
                invalid.append([{**rows[0], field: value}])
        for day in ("20240201", "2024-02-31", "2024-02-01T00:00", None):
            invalid.append([{**rows[0], "date": day}])
        for case in invalid:
            with self.subTest(case=case), self.assertRaises(ValueError):
                analyze_prices(case)
