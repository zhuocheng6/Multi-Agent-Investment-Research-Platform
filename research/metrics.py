"""Daily close analytics. Returns, volatility and drawdowns are fractions."""

from bisect import bisect_right
from calendar import monthrange
from datetime import date
from itertools import pairwise
from math import isfinite, sqrt
from statistics import mean, stdev

MAX_GAP_DAYS = 7
MIN_WEEKDAY_COVERAGE = 0.85


def _price(value: object) -> float:
    if type(value) not in (float, int) or value <= 0 or not isfinite(value):
        raise ValueError("Expected a positive finite price")
    return float(value)


def validated_prices(rows: list[dict]) -> dict[date, float]:
    """Validate before indexing so duplicates or missing adjustments never disappear."""
    if not rows:
        raise ValueError("No daily prices available")
    prices = {}
    previous = None
    for row in rows:
        try:
            day = date.fromisoformat(row["date"])
            if day.isoformat() != row["date"] or (previous and day <= previous):
                raise ValueError("Expected unique, ascending YYYY-MM-DD dates")
            _price(row["close"])
            prices[day] = _price(row["adj_close"])
        except (TypeError, KeyError, OverflowError, ValueError) as exc:
            raise ValueError(f"Invalid daily price at row {len(prices) + 1}") from exc
        previous = day
    if not isfinite(max(prices.values()) / min(prices.values()) * 100):
        raise ValueError("Adjusted price ratio is out of range")
    return prices


def _covered(days: list[date]) -> bool:
    """Allow ordinary holidays, reject long gaps and sparse weekday histories."""
    if any((b - a).days > MAX_GAP_DAYS for a, b in pairwise(days)):
        return False
    weeks, extra = divmod((days[-1] - days[0]).days + 1, 7)
    weekdays = weeks * 5 + sum((days[0].weekday() + i) % 7 < 5 for i in range(extra))
    return sum(day.weekday() < 5 for day in days) >= weekdays * MIN_WEEKDAY_COVERAGE


def _rsi(prices: list[float]) -> float:
    """Wilder's 14-change RSI with a neutral midpoint for a flat series."""
    changes = [b - a for a, b in pairwise(prices)]
    gain = mean(max(delta, 0) for delta in changes[:14])
    loss = mean(max(-delta, 0) for delta in changes[:14])
    for delta in changes[14:]:
        gain += (max(delta, 0) - gain) / 14
        loss += (max(-delta, 0) - loss) / 14
    return 50.0 if gain == loss == 0 else gain / (gain + loss) * 100


def _period(
    prices: dict[date, float], reference: dict[date, float], months: int
) -> dict | None:
    days = list(prices)
    end = days[-1]
    year, month0 = divmod(end.year * 12 + end.month - 1 - months, 12)
    if year < 1:
        return None
    cutoff = date(year, month0 + 1, min(end.day, monthrange(year, month0 + 1)[1]))
    index = bisect_right(days, cutoff) - 1
    if index < 0 or (cutoff - days[index]).days > MAX_GAP_DAYS:
        return None
    days = days[index:]
    if not _covered(days):
        return None

    start = days[0]
    # Never shift the comparison to a nearby date or forward-fill missing quotes.
    if start not in reference or end not in reference or not _covered(
        [d for d in reference if start <= d <= end]
    ):
        reference = {}
    change = prices[end] / prices[start] - 1
    benchmark_return = reference[end] / reference[start] - 1 if reference else None
    daily = [prices[b] / prices[a] - 1 for a, b in pairwise(days)]
    peak = prices[start]
    drawdown = 0.0
    series = []
    for day in days:
        peak = max(peak, prices[day])
        drawdown = min(drawdown, prices[day] / peak - 1)
        series.append({
            "date": day.isoformat(),
            "value": prices[day] / prices[start] * 100,
            "benchmark": reference[day] / reference[start] * 100 if day in reference else None,
        })
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "return": change,
        "max_drawdown": drawdown,
        "volatility": stdev(daily) * sqrt(252),
        "benchmark_return": benchmark_return,
        "excess_return": change - benchmark_return if benchmark_return is not None else None,
        "series": series,
    }


def analyze_prices(rows: list[dict], benchmark: list[dict] | None = None) -> dict:
    """Analyze ordered rows of date, close and adj_close using adjusted prices.

    The headline close is unadjusted. Each window starts on the last session
    on or before its calendar anniversary. A missing comparison never erases
    valid security history. Invalid security history raises ValueError.
    """
    prices = validated_prices(rows)
    try:
        reference = validated_prices(benchmark) if benchmark else {}
    except ValueError:
        reference = {}
    days = list(prices)
    # Restart the indicators after any long break in the data.
    start = 0
    for i, (a, b) in enumerate(pairwise(days), 1):
        if (b - a).days > MAX_GAP_DAYS:
            start = i
    recent = days[start:]

    def sma(n: int) -> float | None:
        if len(recent) < n or not _covered(recent[-n:]):
            return None
        return mean(prices[day] for day in recent[-n:])

    rsi = None
    if len(recent) >= 15 and _covered(recent[-15:]) and _covered(recent):
        rsi = _rsi([prices[day] for day in recent])
    return {
        "as_of": days[-1].isoformat(),
        "close": float(rows[-1]["close"]),
        "sessions": len(days),
        "sma20": sma(20),
        "sma50": sma(50),
        "rsi14": rsi,
        "periods": {
            label: _period(prices, reference, months)
            for label, months in (("1M", 1), ("3M", 3), ("1Y", 12), ("3Y", 36), ("5Y", 60), ("10Y", 120))
        },
    }
