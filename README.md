# Grove · Investment planner

A local dashboard for planning Wealthfront deposits and exploring market history. The two views answer different questions.

- **Wealthfront plan** shows how much cash is left after your emergency fund and upcoming costs. Compare account balances before and after a hypothetical deposit.
- **Market view** compares US stocks, international stocks, US bonds and short Treasury bills. Add one US-listed stock or ETF, inspect declines and replay a proposed deposit.

Grove does not connect to a brokerage, place orders or rate securities. The original notebook’s random news sentiment, fixed confidence scores and AI votes have been removed. The optional [notebook](final.ipynb) now uses the same daily price calculations as the dashboard.

## Run locally

Use Python 3.11 or later. Python 3.13 is the tested setup. No API keys are required. On macOS, double-click **Start dashboard.command** from a trusted checkout. It sets up a local virtual environment and opens the dashboard. Alternatively, run the following from the repository root.

```sh
python3.13 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python app.py --open
```

On Windows use `py -3.13 -m venv .venv` and `.venv\Scripts\activate` for the first two commands. Use a current browser. The server binds to [127.0.0.1:8891](http://127.0.0.1:8891/) and prints a different local URL if that port is busy. Stop it with Control-C. To run without opening a tab, omit `--open`. The planner works without market access.

## Make a plan

1. Choose **Start my plan** to clear every sample balance and deposit. Enter current Wealthfront cash and any new funds **once**. Exclude investments and money already counted in Cash from the new funds field.
2. Set monthly essentials, reserve months and upcoming expenses. Under **Other savings & debt**, enter only liquid emergency savings held elsewhere and one-time debt payments beyond your regular bills. Check other obligations and employer benefits separately.
3. Use **Edit accounts** for existing balances, including rollovers in their destination IRA. Enter extra deposits only where you want them. Include one owner’s plan at a time. Custodial money belongs to the child. Totals track the accounts entered, including earmarked balances.
4. Set the **Share to invest**. A fresh plan starts at zero. Optional deposits come out of this budget first. The remainder splits between a taxable Wealthfront Portfolio and Bond Portfolio. The second slider sets the share going to Wealthfront Portfolio. Review the dollar amounts under **Money movements**.
5. To work toward a specific stock weight, open **Find a split for a stock target**. Enter the managed portfolio’s stock share and your own target across those two taxable accounts. The calculator checks all whole-percentage deposit splits, assuming the Bond Portfolio has zero stocks. It shows the attainable range without sales. Review any minimum deposit warnings before acting.
6. Under **Market view**, check the as-of date. Change the lookback, toggle chart lines, or use arrow keys on the chart. Set the stock and US shares to fit your scenario. The initial 70% and 60% assumptions are examples. Applying a stock target copies your managed stock assumption into this view. Compare depositing now with 3, 6 or 12 monthly installments.

**Privacy** — No login, account number, API key or bank connection is needed. Calculations use JavaScript in the browser. Reloading clears the plan. **Local files** optionally downloads or opens an unencrypted `grove-plan.local.json` containing balances and planner inputs. Keep it private. Market sliders, the target helper and tickers are temporary. Market requests send tickers to Yahoo Finance via the local Python server. yfinance can cache cookies and exchange metadata under the ignored `.cache/` directory. The project serves only its listed web assets and the price endpoint.

## What the numbers mean

- **Cash target** = max(0, monthly essentials × months − outside emergency cash) + upcoming expenses + one-time debt payments. Outside emergency money cannot offset upcoming expenses. A shortfall pauses investments and never causes a sale. Existing invested balances affect the account totals and target calculator, never the cash available.
- **Budget** = max(0, available cash − cash target) × chosen share. The model works in integer cents and allocates rounding differences to the other account. It stops investment deposits on missing essentials, overcommitted funds or regular IRA deposits above the combined remaining room entered. That room is a user input. The tool cannot determine eligibility, deductibility, taxes, contribution limits, actual account minimums or the right level of risk for you.
- **Market proxies** are VTI (US stocks), VXUS (international stocks), BND (US investment-grade bonds) and SGOV (0–3 month Treasury bills). SGOV has market risk. Its historical return is different from the Wealthfront Cash APY. These are illustrations, not selections for your portfolio.
- **Data** comes from Yahoo Finance through [yfinance](https://github.com/ranaroussi/yfinance) for personal research. History uses five years of daily prices where available. Price is the provider’s Close. Calculations use its Adj Close, which may be revised or equal Close if adjustments are unavailable. The provider can delay, omit or misstate data. Verify important numbers independently. The code screens US exchanges, USD and symbol identity, excludes today before 4:30 pm Eastern and flags quotes older than four calendar days. This cutoff is a heuristic. It does not verify an exchange’s official close. Cache lifetime is 15 minutes. Use **Refresh data** to request a fresh snapshot.
- **Return** is cumulative from the last available session on or before the calendar anniversary, within seven days. Periods with gaps over seven days or less than 85% weekday coverage are omitted. Excess return is the difference in percentage points versus VTI on matching endpoints. Volatility uses the sample standard deviation of daily returns × √252. Drawdown is the largest peak-to-trough decline during the window.
- **Historical replay** invests only the new managed and Bond Portfolio deposits in a hypothetical mix of VTI, VXUS and BND. It assumes buy-and-hold on matching dates without advisory fees, taxes, trading costs or rebalancing. It excludes cash, existing holdings, other deposits and stale histories. Results differ from a real Wealthfront portfolio. The monthly schedule divides deposits into installments. It does not forecast results or simulate monthly returns.

## Sources to check before acting

- [Wealthfront account types](https://support.wealthfront.com/hc/en-us/articles/211007443-What-types-of-accounts-does-Wealthfront-currently-support), [fees](https://support.wealthfront.com/hc/en-us/articles/13992378758676-Understanding-Wealthfront-fees), [minimums](https://www.wealthfront.com/static/documents/form_adv_part_2.pdf), [deposit rules](https://support.wealthfront.com/hc/en-us/articles/211003843-How-do-I-fund-my-account) and [custodial ownership](https://support.wealthfront.com/hc/en-us/articles/209335586-Custodial-accounts).
- [Cash](https://www.wealthfront.com/cash), [Treasury ladders](https://support.wealthfront.com/hc/en-us/articles/23265024478484-Wealthfront-s-Bond-Ladders) and [bond ETF portfolios](https://support.wealthfront.com/hc/en-us/articles/14756022051988-Wealthfront-s-Bond-Portfolios) have different risks and liquidity.
- [IRS rules for traditional and Roth IRA contributions](https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-ira-contribution-limits), [FINRA on reserves and debt](https://www.finra.org/investors/investing/investing-basics/financial-foundations), [Investor.gov on time horizons](https://www.investor.gov/introduction-investing/investing-basics/save-and-invest/gauge-your-risk-tolerance), [asset allocation](https://www.investor.gov/introduction-investing/getting-started/asset-allocation) and [FINRA on installment investing](https://www.finra.org/investors/insights/dollar-cost-averaging).
- [Vanguard funds](https://investor.vanguard.com/investment-products/list/all) and [iShares SGOV](https://www.ishares.com/us/products/314116/sgov).

Grove is independent of Wealthfront. This is a planning and research tool. Historical results do not predict future returns.

## Test without live requests

Python’s standard library runs the market and HTTP tests. Node.js 20+ runs the planner tests. Node.js is optional for running the application.

```sh
python -m unittest discover -s tests
node --test tests/plan.test.mjs
```
