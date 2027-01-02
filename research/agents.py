"""Independent, evidence-linked research checks for US-listed equities."""

import json
import math
import os
import re
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import asdict, dataclass, field
from datetime import UTC, date, datetime, timedelta
from http.client import HTTPConnection
from urllib.parse import quote, urlsplit

from . import market

_POOL = ThreadPoolExecutor(max_workers=6, thread_name_prefix="research")
_RATES = {"^TNX": "10-year Treasury", "^IRX": "13-week Treasury bill"}
_SAMPLE_TIME = datetime(2025, 10, 31, 22, tzinfo=UTC)


def _collect(symbol, now):
    """Fetch independent inputs in parallel. Provider failures are local to a feed."""
    import yfinance as yf

    jobs = {
        "history": _POOL.submit(market.get_market, symbol, benchmark="VTI"),
        "info": _POOL.submit(lambda: yf.Ticker(symbol).info),
        "news": _POOL.submit(lambda: yf.Ticker(symbol).get_news(count=12)),
        **{key: _POOL.submit(_rate, yf.Ticker, key, now) for key in _RATES},
    }
    done, pending = wait(jobs.values(), timeout=20)
    for job in pending:
        job.cancel()
    return {k: f.result() for k, f in jobs.items() if f in done and not f.exception()}


def _number(value):
    if type(value) in (int, float) and -1e20 < value < 1e20 and math.isfinite(value):
        return value
    return None


def _date(value):
    """Yahoo uses both Unix seconds and offset-aware ISO timestamps."""
    try:
        if _number(value) is not None:
            return datetime.fromtimestamp(value, UTC)
        stamp = datetime.fromisoformat(value)
        if stamp.tzinfo:
            return stamp.astimezone(UTC)
    except (ValueError, TypeError, OverflowError, OSError):
        pass
    return None


def _rate(factory, key, now):
    ticker = factory(key)
    frame = ticker.history(period="3mo", auto_adjust=False, actions=False, timeout=8)
    if frame.empty or ticker.history_metadata.get("symbol") != key:
        return None
    dates = []
    cutoff = market._cutoff(now)
    for stamp, close in frame["Close"].items():
        day = stamp.date()
        if day > cutoff:
            continue
        if day.weekday() >= 5 or (dates and day <= dates[-1][0]):
            return None
        if _number(close) is not None and -5 <= close <= 25:
            dates.append((day, close))
    return dates


def _sample():
    """Invented observations exercise the same analysts without any I/O."""
    now = _SAMPLE_TIME
    return {
        "info": {
            "symbol": "DEMO", "longName": "Example Works", "quoteType": "EQUITY",
            "currency": "USD", "financialCurrency": "USD", "exchange": "NYQ",
            "mostRecentQuarter": datetime(2025, 9, 30, tzinfo=UTC).timestamp(),
            "regularMarketTime": now.timestamp(), "revenueGrowth": 0.082,
            "profitMargins": 0.144, "operatingCashflow": 374_000_000,
            "trailingPE": 24.2, "priceToBook": 3.6, "priceToSalesTrailing12Months": 3.5,
        },
        "history": {
            "symbol": "DEMO", "kind": "EQUITY", "currency": "USD", "stale": False,
            "periods": {"1Y": {
                "start": "2024-10-31", "end": "2025-10-31", "return": 0.132,
                "max_drawdown": -0.189, "volatility": 0.238, "benchmark_return": 0.101,
            }},
        },
        "^TNX": [(date(2025, 10, 31), 4.25)],
        "^IRX": [(date(2025, 10, 31), 3.92)],
        "news": [
            {"content": {"title": title, "pubDate": f"2025-10-{day}T14:00:00Z"}}
            for day, title in [(30, "Example Works opens a second distribution center"),
                               (25, "Example Works publishes its quarterly results")]
        ],
    }


@dataclass
class Section:
    key: str
    title: str
    note: str
    evidence: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    findings: list = field(default_factory=list)

    def record(self, ref, label, value, display, period, url, basis):
        self.evidence.append(dict(id=ref, label=label, value=value, display=display,
                                  period=period, url=url, basis=basis))

    def explain(self, text, *refs):
        self.findings.append(dict(text=text, refs=list(refs)))

    def finish(self, demo):
        status = "unavailable" if not self.evidence else "partial" if self.warnings else "available"
        if demo:
            for item in self.evidence:
                item["url"] = None
                item["basis"] = "Synthetic example"
        return dict(**asdict(self), status=status)


def _yahoo(symbol, page):
    return f"https://finance.yahoo.com/quote/{quote(symbol, safe='')}/{page}/"


def _fundamentals(info, now):
    s = Section("fundamentals", "Business performance",
                "Check the latest filing for changes in margins and the timing of cash receipts.")
    quarter = _date(info.get("mostRecentQuarter"))
    if not quarter or not timedelta(0) <= now - quarter <= timedelta(days=200):
        s.warnings.append("A recent fiscal quarter could not be confirmed. Financial metrics withheld.")
        return s
    period = f"Quarter ended {quarter.date()}"
    source = _yahoo(info["symbol"], "key-statistics")
    growth = _number(info.get("revenueGrowth"))
    margin = _number(info.get("profitMargins"))
    cash = _number(info.get("operatingCashflow")) if info.get("financialCurrency") == "USD" else None
    if growth is not None:
        s.record("F1", "Revenue growth", growth, f"{growth:+.1%}", period, source, "Quarterly, year over year")
        trend = ("rose" if growth > 0 else "fell") + f" {abs(growth):.1%}"
        s.explain(f"Quarterly revenue {trend if growth else 'was unchanged'} from a year earlier.", "F1")
    else:
        s.warnings.append("Quarterly revenue growth unavailable.")
    if margin is not None:
        s.record("F2", "Net margin", margin, f"{margin:.1%}", period, source, "Trailing 12 months")
        s.explain(f"Net income was {margin:.1%} of trailing revenue.", "F2")
    else:
        s.warnings.append("Net margin unavailable.")
    if cash is not None:
        display = ("−" if cash < 0 else "") + (
            f"${abs(cash)/1e6:,.1f}M" if abs(cash) >= 1e6 else f"${abs(cash):,.0f}"
        )
        s.record("F3", "Operating cash flow", cash, display,
                 period, source, "Trailing 12 months, USD")
        if margin is not None and cash * margin < 0:
            s.explain("Net margin and operating cash flow had opposite signs.", "F3", "F2")
    else:
        s.warnings.append("Operating cash flow in USD unavailable.")
    return s


def _valuation(info, now):
    s = Section("valuation", "Valuation",
                "Compare multiples with similar businesses. Different margins and growth rates can explain gaps.")
    stamp = _date(info.get("regularMarketTime"))
    if not stamp or not timedelta(0) <= now - stamp <= timedelta(days=5):
        s.warnings.append("Recent quote time unavailable. Multiples withheld.")
        return s
    if info.get("financialCurrency") != "USD":
        s.warnings.append("Financial statements in USD could not be verified.")
        return s
    source = _yahoo(info["symbol"], "key-statistics")
    for ref, key, label, basis in [
        ("V1", "trailingPE", "Price / earnings", "Trailing 12 months"),
        ("V2", "priceToSalesTrailing12Months", "Price / sales", "Trailing 12 months"),
        ("V3", "priceToBook", "Price / book", "Latest reported book value"),
    ]:
        value = _number(info.get(key))
        if value is None or value <= 0:
            s.warnings.append(f"{label} unavailable or nonpositive.")
            continue
        s.record(ref, label, value, f"{value:,.2f}×", f"Quote {stamp.date()}", source, basis)
        if ref == "V1" and value >= 0.01:
            s.explain(f"At {value:,.2f}× trailing earnings, the implied earnings yield was {1/value:.1%}.", ref)
        if ref == "V2":
            s.explain(f"Each dollar of trailing sales corresponded to ${value:,.2f} of market value.", ref)
    return s


def _macro(inputs, now):
    s = Section("macro", "Interest rates",
                "The two Treasury quotes use different conventions. Neither measures a cash account’s return.")
    for i, (key, label) in enumerate(_RATES.items(), 1):
        rows = inputs.get(key)
        if not rows or not 0 <= (now.date() - rows[-1][0]).days <= 4:
            s.warnings.append(f"{label} data missing or stale.")
            continue
        day, rate = rows[-1]
        ref = f"M{i}"
        url = _yahoo(key, "history")
        s.record(ref, label, rate, f"{rate:.3f}%", str(day), url, f"{key} daily close")
        if len(rows) >= 21 and (day - rows[-21][0]).days <= 35:
            start, prior = rows[-21]
            delta = (rate - prior) * 100
            s.record(ref + "a", "20-observation change", delta, f"{delta:+.1f} bp",
                     f"{start} to {day}", url, f"{key} yield change")
            s.explain(f"The {label} quote changed {delta:+.1f} basis points over 20 observations.",
                      ref, ref + "a")
        else:
            s.explain(f"The {label} quote was {rate:.3f}% on {day}.", ref)
    return s


def _risk(symbol, history):
    s = Section("risk", "Historical risk",
                "Drawdown measures the worst fall from an earlier high in this period. Future losses may be larger.")
    window = history.get("periods", {}).get("1Y")
    if history.get("stale") or not window:
        s.warnings.append("A recent, complete year of daily prices could not be verified.")
        return s
    period = f"{window['start']} to {window['end']}"
    values = {}
    for ref, key, label, ticker in [
        ("R1", "max_drawdown", "Worst drawdown", symbol),
        ("R2", "volatility", "Annualized volatility", symbol),
        ("R3", "return", "One-year return", symbol),
        ("R4", "benchmark_return", "VTI return", "VTI"),
    ]:
        number = _number(window.get(key))
        if number is not None:
            values[key] = number
            s.record(ref, label, number, f"{number:.1%}", period, _yahoo(ticker, "history"),
                     f"{ticker} adjusted daily closes")
        else:
            s.warnings.append(f"{label} unavailable.")
    if "max_drawdown" in values and "return" in values:
        s.explain(f"The stock returned {values['return']:+.1%} over one year. Its largest decline "
                  f"from a prior high was {abs(values['max_drawdown']):.1%}.", "R1", "R3")
    if "return" in values and "benchmark_return" in values:
        change = 100 * (values["return"] - values["benchmark_return"])
        gap = "above" if change > 0 else "below"
        comparison = (f"was {abs(change):.1f} percentage points {gap} VTI’s"
                      if abs(change) >= 0.05 else "matched VTI’s to a tenth of a percentage point")
        s.explain(f"The stock’s one-year return {comparison}.", "R3", "R4")
    return s


def _article_url(content):
    for key in ("canonicalUrl", "clickThroughUrl"):
        source = content.get(key)
        url = source.get("url") if isinstance(source, dict) else None
        if not isinstance(url, str) or len(url) > 2048 or re.search(r"[\s\\\x00-\x1f]", url):
            continue
        try:
            link = urlsplit(url)
            if link.scheme == "https" and re.fullmatch(
                r"(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}", link.netloc
            ) and not link.hostname.endswith((".local", ".localhost", ".internal")):
                return url
        except ValueError:
            continue
    return None


def _news(symbol, items, now, demo, verified):
    s = Section("news", "Recent coverage",
                "Publisher headlines can mention several companies. Check the article and issuer disclosures.")
    if not verified:
        s.warnings.append("Company identity unverified. Headlines withheld.")
        return s
    if not isinstance(items, list):
        s.warnings.append("The news feed failed or timed out.")
        return s
    articles = []
    for item in items[:12]:
        content = item.get("content") if isinstance(item, dict) else None
        if not isinstance(content, dict):
            continue
        title = content.get("title")
        stamp = _date(content.get("pubDate")) or _date(content.get("displayTime"))
        if not isinstance(title, str) or not title.strip() or not stamp or not now - timedelta(days=30) <= stamp <= now:
            continue
        finance = content.get("finance")
        tickers = finance.get("stockTickers") if isinstance(finance, dict) else None
        if isinstance(tickers, list) and tickers and not any(
            isinstance(t, dict) and t.get("symbol") == symbol for t in tickers
        ):
            continue
        url = _article_url(content)
        if demo or url:
            articles.append((stamp, " ".join(title.split())[:240], url))
    seen = set()
    for stamp, title, url in sorted(articles, key=lambda row: row[0], reverse=True):
        if title.casefold() in seen or url in seen:
            continue
        seen.add(title.casefold())
        if url:
            seen.add(url)
        source = urlsplit(url).hostname if url else "Example publisher"
        s.record(f"N{len(s.evidence)+1}", title, None, source, str(stamp.date()), url, "Published, UTC")
        if len(s.evidence) == 4:
            break
    if s.evidence:
        s.explain(f"The latest displayed headline was published on {s.evidence[0]['period']}.", "N1")
    else:
        s.warnings.append("No dated, linked headlines passed the 30-day filter.")
    return s


def _ollama_post(endpoint, payload):
    # A literal loopback address through http.client bypasses proxies and redirects.
    connection = HTTPConnection("127.0.0.1", 11434, timeout=8)
    try:
        connection.request("POST", endpoint, json.dumps(payload), {"Content-Type": "application/json"})
        response = connection.getresponse()
        limit = 262144 if endpoint == "/api/show" else 16384
        body = response.read(limit + 1)
        if response.status != 200 or len(body) > limit:
            raise ValueError("Unavailable local model")
        return json.loads(body)
    finally:
        connection.close()


def _rank(model, choices, count):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,100}", model) or "cloud" in model.lower():
        raise ValueError("Only simple local model names are accepted")
    info = _ollama_post("/api/show", {"model": model})
    if info.get("remote_host") or info.get("remote_model") or not info.get("model_info"):
        raise ValueError("A local model could not be confirmed")
    schema = {"type": "object", "properties": {"ids": {
        "type": "array", "items": {"type": "string", "enum": list(choices)},
        "minItems": count, "maxItems": count, "uniqueItems": True,
    }}, "required": ["ids"], "additionalProperties": False}
    prompt = (f"Prepare a balanced research digest. Select {count} distinct findings by evidence ID, "
              "one per category (first letter), prioritizing financial performance, valuation and risk. "
              "Include both favorable and adverse observations when available. Return only a JSON "
              'object with an "ids" array. Findings: ' + json.dumps(choices))
    answer = _ollama_post("/api/generate", {
        "model": model, "prompt": prompt, "stream": False, "format": schema,
        "options": {"temperature": 0, "num_predict": 128},
    })
    result = json.loads(answer["response"])
    ids = result["ids"]
    if (answer.get("done") is not True or set(result) != {"ids"} or not isinstance(ids, list)
            or len(ids) != count or not all(type(i) is str and i in choices for i in ids)
            or len({i[0] for i in ids}) != count):
        raise ValueError("Unexpected evidence selection")
    return ids


def _synthesize(sections, demo):
    # Extractive synthesis. Only validated IDs can leave the model boundary.
    choices = {}
    defaults = []
    for section in sections:
        for i, finding in enumerate(section.findings):
            key = finding["refs"][0]
            choices[key] = finding
            if not i:
                defaults.append(key)
    picks = defaults[:3]
    mode = "rules"
    model = os.environ.get("GROVE_OLLAMA_MODEL", "").strip()
    if model and not demo and len(choices) > 1:
        task = _POOL.submit(_rank, model, {k: v["text"] for k, v in choices.items()}, len(picks))
        try:
            picks = task.result(timeout=15)
            mode = "ollama"
        except Exception:
            task.cancel()
            mode = "fallback"
    return {"mode": mode, "items": [choices[key] for key in picks]}


def get_research(symbol: str, demo: bool = False) -> dict:
    """Return a cited snapshot. Invalid symbols raise ValueError before any I/O."""
    if not isinstance(demo, bool):
        raise ValueError("Invalid demo flag")
    symbol = "DEMO" if demo else market.validate_symbol(symbol)
    if "." in symbol:
        raise ValueError("Research requires a US-listed equity.")
    now = _SAMPLE_TIME if demo else market._now()
    warnings = []
    if demo:
        inputs = _sample()
    else:
        try:
            inputs = _collect(symbol, now)
        except ImportError:
            inputs = {}
            warnings.append("Install yfinance to enable live research.")
    info = inputs.get("info")
    if (not isinstance(info, dict) or info.get("symbol") != symbol or info.get("quoteType") != "EQUITY"
            or info.get("currency") != "USD" or not isinstance(info.get("exchange"), str)
            or info["exchange"] not in market._EXCHANGES):
        info = {}
        warnings.append("No verified US equity profile in USD. Check the symbol or retry the data provider.")
    history = inputs.get("history", {})
    if (history.get("symbol") != symbol or history.get("kind") != "EQUITY"
            or history.get("currency") != "USD"):
        history = {}
    verified = bool(info or history)
    if not verified:
        warnings.append("Only market context can be shown. Funds and non-US listings are unsupported.")
    currency = info.get("financialCurrency")
    if info and currency != "USD":
        label = currency if isinstance(currency, str) and re.fullmatch("[A-Z]{3}", currency) else "unknown"
        warnings.append(f"Financial reporting currency is {label}. USD cash flows and multiples withheld.")
    sections = [
        _fundamentals(info, now), _valuation(info, now), _risk(symbol, history), _macro(inputs, now),
        _news(symbol, inputs.get("news"), now, demo, verified),
    ]
    name = info.get("longName") or history.get("name") or symbol
    return {
        "symbol": symbol, "name": name[:100] if isinstance(name, str) else symbol, "demo": demo,
        "as_of": now.isoformat(timespec="seconds"), "warnings": warnings,
        "sections": [s.finish(demo) for s in sections],
        "summary": _synthesize(sections if verified else [], demo),
    }
