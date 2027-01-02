# Stock research

[Back to Grove](../README.md)

Open **Research**. The initial report uses a fictional company, prices and headlines. It runs entirely on your machine, even with Ollama enabled. Enter a US-listed stock symbol such as `AAPL` or `BRK-B` and choose **Run research** to request current provider data. For ETFs and supported international listings, use **Markets**.

Select a reference such as **R1** to find the observation behind a sentence. Open its source link to check the provider’s figures. **Save report** downloads a JSON snapshot with dates, exact numeric inputs to the findings, and references. Provider pages can change after export. Verify important figures against the issuer’s [SEC filings](https://www.sec.gov/edgar/search/).

## How the five checks work

Each check uses explicit rules and reports its own data gaps. They share Yahoo Finance data through [yfinance](https://github.com/ranaroussi/yfinance), so several checks can share the same error. The report gives no trade instructions, probability of success or price prediction.

| References | Calculation | Limits |
| --- | --- | --- |
| **F** · Business performance | Quarterly revenue growth from one year earlier, trailing net margin and trailing operating cash flow. | The latest reported quarter must be within 200 days. The financial period end can precede the filing date. Cash flow is shown only for USD financials. |
| **V** · Valuation | Positive trailing price/earnings, price/sales and price/book multiples from the provider. Implied earnings yield is 1 divided by [trailing P/E](https://www.investor.gov/introduction-investing/investing-basics/glossary/price-earnings-pe-ratio). | Requires USD financials and a quote time within five days. Earnings yield is a historical ratio. It does not estimate future returns. |
| **R** · Historical risk | One year of adjusted daily closes. Return is the change from start to end. Drawdown is the worst decline from a prior peak. Volatility is the sample standard deviation of daily returns times √252. | Uses the [market history checks](methodology.md). Prices over four calendar days old or an incomplete year suppress the section. A VTI comparison requires matching period endpoints. |
| **M** · Interest rates | Yahoo’s [10-year Treasury quote](https://finance.yahoo.com/quote/%5ETNX/) and 13-week bill quote (`^IRX`). A change uses the latest close minus the close 20 observations earlier, in percentage points times 100. | Quotes must be within four calendar days. The two series use different yield conventions. Neither measures the total return of a bond fund. |
| **N** · Recent coverage | Up to four distinct linked headlines from a sample of 12 recent stories, sorted by publication time. | Excludes articles older than 30 days, future dates, unsafe URL formats and conflicting ticker tags. Articles can still cover several companies. Grove reads headline metadata only. |

Each lookup requests the stock, VTI and both Treasury symbols through the local Python server. Plan files, goals and balances stay out of these requests. The server waits up to 20 seconds for the feeds. Missing observations remain absent. A failed live request never substitutes example values. Market history can be cached for 15 minutes.

## Optional local summary selection

By default, Grove extracts up to three cited findings, starting with company performance, valuation and risk. A local Ollama model can choose which findings to highlight. The model receives candidate sentences and evidence IDs, excluding account data and publisher text. Grove validates the selected IDs and renders the original sentences. A timeout, unrecognized ID, duplicate category or invalid response restores the default selection.

1. Run [Ollama in local-only mode](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) with a model already installed on this computer. Set `OLLAMA_NO_CLOUD=1` for the Ollama process and restart it. Use `ollama list` to find the exact local model name.
2. Set `GROVE_OLLAMA_MODEL` to that name in the environment that starts Grove. For example, if `gemma3:4b` is already installed, run `GROVE_OLLAMA_MODEL=gemma3:4b grove-planner --open` in a POSIX shell. Unset the variable and restart Grove to disable selection.
3. Run a live report. The summary indicates whether Ollama selected the findings or Grove used its rules.

Grove connects only to `127.0.0.1:11434` for [structured model output](https://docs.ollama.com/capabilities/structured-outputs). It never downloads a model or uses an API key. The selection step waits up to 15 seconds. A container’s loopback address belongs to that container, so native installation is simpler for this option.

## Local API

- `GET /api/research?demo=1` returns the deterministic example.
- `GET /api/research?symbol=ACME` requests a stock report. Replace `ACME` with a supported symbol.

The response includes `demo`, `symbol`, `name`, `as_of` (UTC request time or fixed example timestamp), `warnings`, `sections` and `summary`. Check each section’s status, warnings and observation dates before using its values. Findings reference evidence by ID within the same report. Returns, margins and growth are fractions. Rate levels use percent units and rate changes use basis points. Operating cash flow uses dollars. Read `value` for the underlying number and `display` for rounded presentation.

See [the workflow](../research/agents.py) and [offline tests](../tests/test_agents.py).
