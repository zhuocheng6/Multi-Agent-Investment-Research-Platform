"""Read-only international equity and ETF daily history from Yahoo Finance via yfinance."""

import re
from bisect import bisect_right
from math import isfinite
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from threading import Lock
from zoneinfo import ZoneInfo

from .metrics import analyze_prices, validated_prices

_NY = ZoneInfo("America/New_York")
_EXCHANGES = {"NMS", "NGM", "NCM", "NYQ", "ASE", "PCX", "BTS", "BATS"}
# Exchange code, Yahoo timezone, major currency. GBp is normalized below.
_LISTINGS = {
    "TO": ("TOR", "America/Toronto", "CAD"),
    "L": ("LSE", "Europe/London", "GBP"),
    "DE": ("GER", "Europe/Berlin", "EUR"),
    "PA": ("PAR", "Europe/Paris", "EUR"),
    "AX": ("ASX", "Australia/Sydney", "AUD"),
    "T": ("JPX", "Asia/Tokyo", "JPY"),
    "HK": ("HKG", "Asia/Hong_Kong", "HKD"),
    "NS": ("NSI", "Asia/Kolkata", "INR"),
}
CURRENCIES = {"USD"} | {info[2] for info in _LISTINGS.values()}
_TTL = timedelta(minutes=15)
_CAPACITY = 32


class MarketError(Exception):
    """A user-facing failure to load verified daily prices."""


@dataclass(frozen=True)
class _History:
    name: str
    kind: str
    rows: list[dict]
    fetched: datetime
    currency: str = "USD"
    timezone: str = "America/New_York"


_cache: OrderedDict[str, _History] = OrderedDict()
_lock = Lock()


def validate_symbol(symbol: str) -> str:
    if isinstance(symbol, str) and symbol.isascii():
        s = symbol.strip().upper()
        if re.fullmatch(r"[A-Z]{1,5}|[A-Z]{1,3}-[A-Z]", s):
            return s
        code, _, exchange = s.partition(".")
        if exchange in _LISTINGS and re.fullmatch(r"[A-Z0-9][A-Z0-9-]{0,11}", code):
            return s
    raise ValueError("Enter a supported ticker such as VTI, SAP.DE or 7203.T.")


def _now() -> datetime:
    return datetime.now(UTC)


def _cutoff(now: datetime, timezone: str = "America/New_York") -> date:
    local = now.astimezone(ZoneInfo(timezone))
    # Non-US and FX data use only prior local calendar dates.
    if timezone != _NY.key:
        return local.date() - timedelta(days=1)
    return local.date() - timedelta(days=int(local.time() < time(16, 30)))


def _download(symbol: str, now: datetime) -> _History:
    try:
        import yfinance as yf
    except ImportError:
        raise MarketError("Install the market data dependencies to fetch prices.") from None

    ticker = yf.Ticker(symbol)
    frame = ticker.history(period="11y", auto_adjust=False, actions=False, timeout=8)
    if frame.empty:
        raise MarketError(f"No daily prices for {symbol}. Check the ticker or try again later.")
    meta = ticker.history_metadata
    fx = symbol.endswith("=X")
    listing = _LISTINGS.get(symbol.partition(".")[2])
    exchange, tz, currency = listing or (None, _NY.key, "USD")
    if fx:
        exchange, tz, currency = "CCY", "Europe/London", "USD"
    pence = exchange == "LSE" and meta.get("currency") in {"GBp", "GBX"}
    if (
        meta.get("symbol") != symbol
        or (not pence and meta.get("currency") != currency)
        or meta.get("instrumentType") not in ({"CURRENCY"} if fx else {"EQUITY", "ETF"})
        or meta.get("exchangeTimezoneName") != tz
        or meta.get("exchangeName") not in ({exchange} if exchange else _EXCHANGES)
    ):
        raise MarketError(f"Could not verify the exchange, instrument or quote units for {symbol}.")

    rows = []
    latest = _cutoff(now, tz)
    today = now.astimezone(ZoneInfo(tz)).date()
    for stamp, close, adjusted in frame[["Close", "Adj Close"]].itertuples(name=None):
        day = stamp.date()
        if day > today or day.weekday() > 4:
            raise MarketError(f"Unexpected trading date in the price history for {symbol}.")
        if fx and not (isfinite(close) and close > 0):
            continue
        if fx:
            adjusted = close
        elif pence:
            close, adjusted = close / 100, adjusted / 100
        if day <= latest:
            rows.append({"date": day.isoformat(), "close": close, "adj_close": adjusted})
    validated_prices(rows)
    name = meta.get("longName") or meta.get("shortName") or symbol
    return _History(str(name), meta["instrumentType"], rows, now, currency, tz)


def _load(symbol: str, refresh: bool) -> _History:
    now = _now()
    with _lock:
        cached = _cache.get(symbol)
        if (
            cached and not refresh
            and timedelta() <= now - cached.fetched < _TTL
            and _cutoff(now, cached.timezone) == _cutoff(cached.fetched, cached.timezone)
        ):
            _cache.move_to_end(symbol)
            return cached
    # Keep network calls outside the lock. An older response cannot replace a newer one.
    try:
        result = _download(symbol, now)
    except MarketError:
        raise
    except Exception:
        raise MarketError(f"Could not load valid daily prices for {symbol}. Try again later.") from None
    with _lock:
        if symbol not in _cache or _cache[symbol].fetched <= result.fetched:
            _cache[symbol] = result
            _cache.move_to_end(symbol)
        if len(_cache) > _CAPACITY:
            _cache.popitem(last=False)
    return result


def _convert(history: _History, target: str, refresh: bool,
             quotes_by_pair: dict[str, _History] | None = None) -> tuple[list[dict], dict]:
    """Translate each price via USD, using only FX closes dated on or before it."""
    if history.currency == target:
        return history.rows, {}
    if quotes_by_pair is None:
        quotes_by_pair = {}
    pairs = {}
    for currency in {history.currency, target} - {"USD"}:
        code = currency + "USD=X"
        if code not in quotes_by_pair:
            quotes_by_pair[code] = _load(code, refresh)
        fx = quotes_by_pair[code]
        pairs[code] = (list(row["date"] for row in fx.rows), fx.rows)
    dates_used = {}
    converted = []
    for row in history.rows:
        rates = {"USD": 1.0}
        as_of = {}
        for code, (days, quotes) in pairs.items():
            i = bisect_right(days, row["date"]) - 1
            if i < 0 or (date.fromisoformat(row["date"]) - date.fromisoformat(days[i])).days > 4:
                break
            rates[code[:3]] = quotes[i]["close"]
            as_of[code] = days[i]
        else:
            factor = rates[history.currency] / rates[target]
            dates_used = as_of
            converted.append({"date": row["date"], "close": row["close"] * factor,
                              "adj_close": row["adj_close"] * factor})
    if not converted or converted[-1]["date"] != history.rows[-1]["date"]:
        raise MarketError("Recent exchange rates are missing. Currency conversion is unavailable.")
    return converted, dates_used


def get_market(symbol: str, benchmark: str = "SPY", refresh: bool = False, currency: str | None = None) -> dict:
    """Use native prices by default. Never subtract returns in different currencies."""
    symbol, benchmark = validate_symbol(symbol), validate_symbol(benchmark)
    if currency is not None and currency not in CURRENCIES:
        raise ValueError("Unsupported display currency.")
    stock = _load(symbol, refresh)
    target = currency or stock.currency
    # Both legs use the same snapshot for any shared currency pair.
    fx_snapshot = {}
    rows, fx_dates = _convert(stock, target, refresh, fx_snapshot)
    warnings = []
    try:
        reference = stock if benchmark == symbol else _load(benchmark, refresh)
        if reference.currency != target and currency is None:
            reference = None
            warnings.append("Native currencies differ. Benchmark comparison omitted.")
        reference_rows = _convert(reference, target, refresh, fx_snapshot)[0] if reference else None
    except MarketError:
        reference = reference_rows = None
        warnings.append(f"{benchmark} history unavailable. Comparison omitted.")

    metrics = analyze_prices(rows, reference_rows)
    age = _now().astimezone(ZoneInfo(stock.timezone)).date() - date.fromisoformat(metrics["as_of"])
    stale = age.days > 4
    if stale:
        warnings.append(f"The last available {symbol} close is {age.days} calendar days old.")
    periods = metrics["periods"]
    missing = [key for key, value in periods.items() if value is None]
    if missing:
        warnings.append(f"Insufficient or incomplete price history for {', '.join(missing)}.")
    if reference and any(p and p["benchmark_return"] is None for p in periods.values()):
        warnings.append(f"{benchmark} lacks matching dates or sufficient data for some periods.")
    return {
        **metrics,
        "symbol": symbol,
        "name": stock.name,
        "currency": target,
        "native_currency": stock.currency,
        "native_close": stock.rows[-1]["close"],
        "fx_dates": fx_dates,
        "timezone": stock.timezone,
        "kind": stock.kind,
        "benchmark": benchmark,
        "fetched_at": stock.fetched.isoformat(),
        "stale": stale,
        "warnings": warnings,
    }
