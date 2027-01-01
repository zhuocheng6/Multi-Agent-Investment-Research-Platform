"""Read-only US equity and ETF daily history from Yahoo Finance via yfinance."""

import re
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from threading import Lock
from zoneinfo import ZoneInfo

from .metrics import analyze_prices, validated_prices

_NY = ZoneInfo("America/New_York")
_EXCHANGES = {"NMS", "NGM", "NCM", "NYQ", "ASE", "PCX", "BTS", "BATS"}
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


_cache: OrderedDict[str, _History] = OrderedDict()
_lock = Lock()


def validate_symbol(symbol: str) -> str:
    if not isinstance(symbol, str) or not re.fullmatch(
        r"[A-Za-z]{1,5}|[A-Za-z]{1,3}-[A-Za-z]", symbol.strip()
    ):
        raise ValueError("Enter a US ticker such as AAPL or BRK-B.")
    return symbol.strip().upper()


def _now() -> datetime:
    return datetime.now(UTC)


def _cutoff(now: datetime) -> date:
    local = now.astimezone(_NY)
    return local.date() - timedelta(days=int(local.time() < time(16, 30)))


def _download(symbol: str, now: datetime) -> _History:
    try:
        import yfinance as yf
    except ImportError:
        raise MarketError("Install the market data dependencies to fetch prices.") from None

    ticker = yf.Ticker(symbol)
    frame = ticker.history(period="5y", auto_adjust=False, actions=False, timeout=8)
    if frame.empty:
        raise MarketError(f"No daily prices for {symbol}. Check the ticker or try again later.")
    meta = ticker.history_metadata
    if (
        meta.get("symbol") != symbol
        or meta.get("currency") != "USD"
        or meta.get("instrumentType") not in {"EQUITY", "ETF"}
        or meta.get("exchangeTimezoneName") != _NY.key
        or meta.get("exchangeName") not in _EXCHANGES
    ):
        raise MarketError(f"Unable to verify {symbol} as a supported US-listed stock or ETF in USD.")

    rows = []
    latest = _cutoff(now)
    today = now.astimezone(_NY).date()
    for stamp, close, adjusted in frame[["Close", "Adj Close"]].itertuples(name=None):
        day = stamp.date()
        if day > today or day.weekday() > 4:
            raise MarketError(f"Unexpected trading date in the price history for {symbol}.")
        if day <= latest:
            rows.append({"date": day.isoformat(), "close": close, "adj_close": adjusted})
    validated_prices(rows)
    name = meta.get("longName") or meta.get("shortName") or symbol
    return _History(str(name), meta["instrumentType"], rows, now)


def _load(symbol: str, refresh: bool) -> _History:
    now = _now()
    with _lock:
        cached = _cache.get(symbol)
        if (
            cached and not refresh
            and timedelta() <= now - cached.fetched < _TTL
            and _cutoff(now) == _cutoff(cached.fetched)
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


def get_market(symbol: str, benchmark: str = "SPY", refresh: bool = False) -> dict:
    """Return daily market metrics and provenance, with optional benchmark coverage."""
    symbol, benchmark = validate_symbol(symbol), validate_symbol(benchmark)
    stock = _load(symbol, refresh)
    warnings = []
    try:
        reference = stock if benchmark == symbol else _load(benchmark, refresh)
    except MarketError:
        reference = None
        warnings.append(f"{benchmark} history unavailable. Comparison omitted.")

    metrics = analyze_prices(stock.rows, reference.rows if reference else None)
    age = _now().astimezone(_NY).date() - date.fromisoformat(metrics["as_of"])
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
        "currency": "USD",
        "kind": stock.kind,
        "benchmark": benchmark,
        "fetched_at": stock.fetched.isoformat(),
        "stale": stale,
        "warnings": warnings,
    }
