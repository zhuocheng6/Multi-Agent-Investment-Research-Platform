# Grove · Investment planner

Plan a deposit across accounts at different banks and brokerages, then explore how a hypothetical mix of stocks and bonds behaved in past markets. Grove runs on your computer. **No brokerage login, API key or personal balances are needed to try it.**

Grove uses US dollars and US-listed securities. You choose the reserve, investment budget and allocation. Grove never sells holdings, moves money or issues trading instructions.

## Try it in two minutes

Use Python 3.11 or newer and a current browser. Download or clone this version of the repository, open a terminal in the project folder and choose the commands for your system. On macOS you can also double-click **Start dashboard.command** from a trusted checkout.

**macOS and Linux**

```sh
python3 -m venv .venv
.venv/bin/python -m pip install .
.venv/bin/grove-planner --open
```

**Windows PowerShell**

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install .
.\.venv\Scripts\grove-planner.exe --open
```

Open the printed local address if the browser does not start. The default is [127.0.0.1:8891](http://127.0.0.1:8891/). A busy port triggers an automatic fallback. Press Control-C in the terminal to stop the server. After installation, use the last command to launch Grove again.

To run a development checkout with changes to the web files picked up on reload, activate the virtual environment and run `python app.py --open`. The optional [research notebook](final.ipynb) shares the same daily price calculations.

## Choose a starting point

The first screen shows fictional balances. Try changing the emergency reserve from six to nine months. At $3,000 per month, that raises the cash target from $25,000 to $34,000 and reduces the available surplus from $25,000 to $16,000. Existing investments stay where they are.

| If you want to… | Start here |
| --- | --- |
| Plan across different providers | **Any provider** lets you name the three main categories and add up to 20 accounts with fixed deposits. |
| Track retirement contributions | **US retirement** includes traditional, Roth and SEP IRAs. Enter your verified remaining regular IRA room across providers. |
| Use Wealthfront products | **Wealthfront** adds its cash, automated, direct indexing, bond, brokerage, IRA, custodial and 529 categories with selected minimum deposit warnings. |
| Research a stock or ETF without building a plan | Open **Market view** and enter a US ticker. Use **Custom amount** to model an independent hypothetical deposit. |

### Build a plan

1. Pick a template under **Cash & goals**, then choose **Start my plan**. This clears the example. Changing templates starts over, so save a copy first.
2. Enter available cash, new money, monthly essentials, emergency months and upcoming costs. Count each dollar once. **Other savings & debt** covers outside emergency cash and one-time debt payments.
3. Use **Edit accounts** to rename the cash, core and bond categories. These can be separate accounts or parts of one account. Use **Add an account** for other balances and deposits. Keep different owners’ assets separate.
4. Set **Share to invest**. A blank plan starts at zero. The plan allocates fixed deposits first, then splits the remainder between the core portfolio and bond funds. **Find a split for a stock target** accounts for existing balances in those two categories. Check the resulting dollar amounts under **Money movements**.
5. Open **Market view** for cumulative returns, annualized volatility, drawdowns and the growth of $100. Check the dates and sources. The replay uses three broad ETF proxies and adjustable assumptions. The deposit schedule compares paying now with 3, 6 or 12 installments.

**Scope and limitations.** Custom accounts have no built-in contribution rules. The planner does not determine tax treatment, eligibility or risk tolerance. Market data can be delayed or incomplete. Historical returns cannot predict future results. See [calculation details and sources](docs/methodology.md) before using the results.

## Privacy

Planner calculations run in your browser tab. Reloading clears the inputs. **Local files** lets you save or open a private JSON file. It includes the template, account labels, balances and planner inputs in plain text. Keep it outside the repository. Plans from the earlier Wealthfront-only version open in the Wealthfront template.

Opening **Market view** requests public tickers through the local server using [yfinance](https://github.com/ranaroussi/yfinance) for personal research. The server has no endpoint for plan data. The market library can cache cookies and exchange metadata locally. Keep this single-user app on loopback. See [Security and privacy](SECURITY.md).

## Contribute

Run the offline tests from the repository root with Python 3.11+ and Node.js 22. Node is only needed for development.

```sh
python -m unittest discover -s tests
node --test tests/*.test.mjs
```

The [contribution guide](CONTRIBUTING.md) covers development checks and how to report an issue with synthetic data. The [code map](docs/development.md) explains where to change templates, calculations, market data and the UI.
