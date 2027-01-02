# Planning and market methodology

[Back to Grove](../README.md)

## What the numbers mean

- **Cash target** = max(0, monthly essentials × months − outside emergency cash) + upcoming expenses + one-time debt payments. Outside emergency money cannot offset upcoming expenses. A shortfall pauses investments and never causes a sale. Existing invested balances affect the account totals and target calculator, never the cash available.
- **Budget** = max(0, available cash − cash target) × chosen share. The model works in integer cents and allocates rounding differences to the other account. It stops investment deposits on missing essentials, overcommitted funds or regular IRA deposits above the combined remaining room entered. That room is a user input. The tool cannot determine eligibility, deductibility, taxes, contribution limits, actual account minimums or the right level of risk for you.
- **Market proxies** are VTI (US stocks), VXUS (international stocks), BND (US investment-grade bonds) and SGOV (0–3 month Treasury bills). SGOV has market risk. Its historical return is different from a savings account APY. These funds illustrate broad asset classes.
- **Data** comes from Yahoo Finance through [yfinance](https://github.com/ranaroussi/yfinance) for personal research. Grove requests eleven years of daily prices for windows of up to ten years. Price is the provider’s Close. Calculations use its Adj Close, which may be revised or equal Close if adjustments are unavailable. The provider can delay, omit or misstate data. Verify important numbers independently. Grove checks the ticker, exchange, type, time zone and currency. It excludes today before 4:30 pm Eastern for US securities and uses prior local dates elsewhere, including FX. It flags closes older than four calendar days. This cutoff is a heuristic. It does not verify an exchange’s official close. Cache lifetime is 15 minutes. Use **Refresh data** to request a fresh snapshot.
- **Return** is cumulative from the last available session on or before the calendar anniversary, within seven days. Periods with gaps over seven days or less than 85% weekday coverage are omitted. Excess return is the difference in percentage points versus VTI on matching endpoints. Volatility uses the sample standard deviation of daily returns × √252. Drawdown is the largest peak-to-trough decline during the window.
- **Historical replay** in **My plan** mode invests only the new core and bond deposits in a hypothetical mix of VTI, VXUS and BND. It assumes buy-and-hold on matching dates without advisory fees, taxes, trading costs or rebalancing. It excludes cash, existing holdings, other deposits and stale histories. Actual holdings and results will differ. In **Custom amount** mode the replay uses only the hypothetical amount and chosen stock mix. The monthly schedule divides deposits into installments. It does not forecast results or simulate monthly returns.

## International prices

Markets uses the plan currency. Change it on a new **Any provider** plan. This sets units for the entire plan, without converting old balances. Wealthfront and US retirement use USD. All plan amounts use two decimal places internally, including JPY. Portfolio snapshots and paper accounts use USD independently. Simulate has a separate currency selector.

| Listing | Example | Native unit |
| --- | --- | --- |
| US | VTI | USD |
| Toronto | SHOP.TO | CAD |
| London | VOD.L | GBP, with GBp and GBX divided by 100 |
| Xetra and Paris | SAP.DE and AIR.PA | EUR |
| Sydney | BHP.AX | AUD |
| Tokyo | 7203.T | JPY |
| Hong Kong | 0700.HK | HKD |
| National Stock Exchange of India | INFY.NS | INR |

Grove multiplies each price by USD per unit of the listing currency and divides by USD per unit of the selected currency. Each rate uses the latest close dated on or before the price date, at most four calendar days old. A date without both rates is omitted. Missing rates for the latest price stop the conversion. Calendar dates do not align intraday trading times across exchanges. Spreads, conversion fees, hedging and local tax rules are excluded. Native returns in different currencies are never subtracted.

See [holdings](holdings.md), [stock research](research.md) and [simulations](simulations.md) for the calculations in each workspace.

## Sources to check before acting

- [Wealthfront account types](https://support.wealthfront.com/hc/en-us/articles/211007443-What-types-of-accounts-does-Wealthfront-currently-support), [fees](https://support.wealthfront.com/hc/en-us/articles/13992378758676-Understanding-Wealthfront-fees), [minimums](https://www.wealthfront.com/static/documents/form_adv_part_2.pdf), [deposit rules](https://support.wealthfront.com/hc/en-us/articles/211003843-How-do-I-fund-my-account) and [custodial ownership](https://support.wealthfront.com/hc/en-us/articles/209335586-Custodial-accounts).
- [Cash](https://www.wealthfront.com/cash), [Treasury ladders](https://support.wealthfront.com/hc/en-us/articles/23265024478484-Wealthfront-s-Bond-Ladders) and [bond ETF portfolios](https://support.wealthfront.com/hc/en-us/articles/14756022051988-Wealthfront-s-Bond-Portfolios) have different risks and liquidity.
- [IRS rules for traditional and Roth IRA contributions](https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-ira-contribution-limits), [FINRA on reserves and debt](https://www.finra.org/investors/investing/investing-basics/financial-foundations), [Investor.gov on time horizons](https://www.investor.gov/introduction-investing/investing-basics/save-and-invest/gauge-your-risk-tolerance), [asset allocation](https://www.investor.gov/introduction-investing/getting-started/asset-allocation) and [FINRA on installment investing](https://www.finra.org/investors/insights/dollar-cost-averaging).
- [Vanguard funds](https://investor.vanguard.com/investment-products/list/all) and [iShares SGOV](https://www.ishares.com/us/products/314116/sgov).

Grove is independent of financial institutions. This is a planning and research tool. Historical results do not predict future returns.
