# <img src="web/mark.svg" width="36" height="36" alt=""> Grove

**An open-source investment planner that runs on your computer.** Work out how much cash to keep, see what you own across accounts, and test an investment idea before committing money. Grove opens in your browser and never places orders or moves funds.

[Download v1.0.0](https://github.com/zhuocheng6/Multi-Agent-Investment-Research-Platform/releases/tag/v1.0.0) · [Run from source](#run-from-source) · [Docker](#docker) · [Contribute](CONTRIBUTING.md) · [MIT license](LICENSE)

## Explore the dashboard

Try the fictional examples without a brokerage login, an API key or your own balances. The planner, portfolio tools and example research and simulations work offline after setup. Live data requires internet access.

| Tab | What you can do | Guide |
| --- | --- | --- |
| **My plan** | Set a cash reserve, plan deposits across providers and find a split that moves two accounts toward a stock target without selling. | [Planning formulas](docs/methodology.md) |
| **Portfolio** | Import holdings, inspect concentration, check fund overlap and rebalance toward your own targets. Track paper trades with manual prices and fees. | [CSV formats and paper ledger](docs/holdings.md) |
| **Markets** | Compare a stock or ETF with broad markets. Inspect adjusted returns, volatility and drawdowns, then replay a hypothetical deposit. | [Market calculations](docs/methodology.md) |
| **Research** | Check a US-listed company’s business performance, valuation, historical risk, interest rates and recent headlines. Follow references to the underlying observations. | [Sources and optional local Ollama setup](docs/research.md) |
| **Simulate** | Compare strategies after fees, test investing now versus installments, or run 2,000 retirement paths with a repeatable seed. | [Assumptions and examples](docs/simulations.md) |

## Desktop download

Open the [v1.0.0 release](https://github.com/zhuocheng6/Multi-Agent-Investment-Research-Platform/releases/tag/v1.0.0) and look for an archive matching your operating system and processor. Extract the whole archive before launching. The desktop bundles include Python and open Grove in your default browser.

| Platform | Example archive | Launch |
| --- | --- | --- |
| macOS, Apple silicon (built on macOS 15) | `Grove-1.0.0-Darwin-arm64.zip` | `Grove.app` |
| Windows, x64 | `Grove-1.0.0-Windows-x86_64.zip` | `Grove\Grove.exe` |
| Linux, x86-64 | `Grove-1.0.0-Linux-x86_64.tar.gz` | `./Grove/Grove` |

Desktop builds are **unsigned**. If your operating system blocks a build or your platform is missing, use the source installation below. Use **Quit Grove** to stop the desktop server before closing the tab.

## Run from source

Use Python 3.11 or newer and a current browser. Download and extract the release’s source archive, or clone the repository. Open a terminal in the folder containing `pyproject.toml`. On macOS, you can also double-click **Start dashboard.command** from a trusted checkout.

**macOS and Linux**

```sh
python3 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/grove-planner --open
```

**Windows PowerShell**

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install .
.\.venv\Scripts\grove-planner.exe --open
```

Use the last command to start Grove again. If the browser does not open, use the local address printed in the terminal. The default is [127.0.0.1:8891](http://127.0.0.1:8891/). A busy port triggers an automatic fallback. Press Ctrl+C in the terminal to stop the server.

## Docker

From the source directory, run `docker compose up --build` and open [127.0.0.1:8891](http://127.0.0.1:8891/). The [Compose configuration](compose.yaml) publishes the port only on your computer and requires port 8891 to be free. Run `docker compose down` from the same directory to remove the container.

## Try a real planning question

In the **My plan** example, raise the emergency reserve from six months to nine. At $3,000 in monthly essentials and $7,000 in upcoming expenses, the cash target rises from $25,000 to $34,000. The amount left from $50,000 falls to $16,000. Existing investments stay in place.

1. Select **Any provider**, **US retirement** or **Wealthfront**, then choose **Start my plan**. Pick the currency first. Changing templates or currency resets the planner.
2. Enter available cash, new money and costs. Use **Other savings & debt** to account for emergency savings elsewhere and one-time debt payments. Count each amount once.
3. In **Edit accounts**, name the cash, core and bond categories and add up to 20 other accounts. Choose **Share to invest**. Grove funds fixed deposits first and divides the rest between the core and bond categories. Review **Money movements**.
4. In **Markets**, replay the two flexible deposits or choose **Custom amount** to explore a separate idea. In **Portfolio**, try the [holdings CSV](examples/holdings.csv) and [constituent CSV](examples/constituents.csv) to see how partial fund coverage affects overlap.

## Scope and privacy

- **Currencies.** Any provider supports USD, EUR, GBP, CAD, AUD, JPY, HKD and INR, one currency per plan. Markets supports selected US and international listings such as `BRK-B`, `SHOP.TO` and `SAP.DE`. Portfolio totals and paper trades use USD. Imported foreign holdings require your own exchange rates.
- **Account rules.** The US retirement and Wealthfront templates use USD. Enter verified remaining regular IRA room across providers. Wealthfront includes selected deposit minimum warnings. Custom accounts have no built-in contribution rules. Confirm current restrictions, taxes and eligibility independently.
- **Personal files.** Balances and uploaded files stay in the browser tab. Save before reloading. **Plan files** saves planner inputs, including account names and balances. Earlier Wealthfront-only files open with that template. Positions and paper trades have separate exports. Keep these unencrypted files outside the repository and shared folders.
- **Network access.** Markets, live research and requested price histories send ticker and currency queries through the local server. The data library can cache cookies and exchange metadata. Optional Ollama selection runs on the local machine. Keep Grove on loopback, as it has no user authentication. See [security and privacy](SECURITY.md).
- **Limits.** Grove is independent of financial institutions. It cannot determine the right risk level for you. Prices and company data may be delayed, incomplete or revised. Check observation dates and primary sources. Historical replays, paper returns and simulated outcomes do not establish future performance.

## Development

With the virtual environment active, run `python app.py --open` to work directly from the checkout. Reload to pick up web edits. Run the offline tests from the repository root with Python 3.11+ and Node.js 22. Node is only needed for development.

```sh
python -m unittest discover -s tests
node --test tests/*.test.mjs
```

See the [contribution guide](CONTRIBUTING.md), [code map](docs/development.md), [desktop builder](tools/build_desktop.py) and [research notebook](final.ipynb). Use fictional data in tests, screenshots and issue reports.

## License and market data

Grove’s code is available under the [MIT license](LICENSE). Third-party dependencies, market data and news retain their own terms. Grove retrieves prices through [yfinance](https://github.com/ranaroussi/yfinance), which describes Yahoo Finance API access as intended for personal use. Check the provider’s terms before sharing downloaded data.
