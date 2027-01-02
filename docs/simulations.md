# Simulations

[Back to Grove](../README.md)

Open **Simulate** to compare investment rules, test when to invest a fixed budget, or explore retirement spending. All three views run locally without a brokerage connection. Balances, strategy settings and simulation results stay in the tab and do not enter the planner file.

## Try it offline

1. In **Backtest**, use the synthetic example and select **3Y**. Compare the four ending balances, largest declines and order counts.
2. Set trading cost to zero, then to 20 basis points. Compare each strategy with its earlier result. Move the start date to see how much the ranking depends on the chosen window.
3. Open **Deposit timing**. Change the number and frequency of installments. Expand **Installment schedule** to inspect the budget and actual trade dates.
4. In **Retirement**, keep the seed fixed and change one assumption at a time. Set volatility to zero for a deterministic check, then restore it and try different seeds.

Hover over a chart, tap it, or focus it and use the arrow keys. Home and End jump to the first and last points. A point represents one common trading session in a historical chart and one year in a retirement chart.

## Price history

The default price histories are synthetic weekday series for Asset A, Asset B and Index. They use fixed random draws and include weekdays that real exchanges may close. The symbols in the form take effect only after **Load history**. **Use example** restores the synthetic histories.

Loading sends the requested tickers and optional display currency to Grove’s local market endpoint. The server fetches public price and, where needed, foreign exchange data via yfinance. See [market methodology](methodology.md) for data quality and provider limitations.

- **Native** requires the same currency for all three series. With mixed listings, select one base currency. For example, choose USD to compare a Canadian listing against two US listings. Prices are converted for each historical date through USD using eligible FX closes. FX exposure changes returns. Fees for foreign exchange and hedging are excluded.
- Grove selects each symbol’s longest available adjusted history, up to ten years. It uses only dates present for all three symbols. Separate exchanges can close at different times on the same date. The model simplifies those closes into one daily observation.
- Stale responses, duplicate dates, nonpositive values and mismatched currencies stop the calculation. The last common date must be within seven calendar days of each series end. The selected window needs at least two observations, at least 0.55 observations per elapsed calendar day and no gaps over 12 days. These checks can still miss isolated bad quotes.
- The first common close on or after the requested start and the last on or before the end define the actual test dates. Repeated symbols are allowed. Enter the first asset in all three fields for a single-symbol deposit comparison without another exchange’s holiday calendar.

## Backtest rules

Each strategy receives the same starting budget. Positions can include fractional shares. Previously held positions earn each adjusted close-to-close return before the next trade. Cash earns zero. The last value marks open positions at the closing price without a forced sale.

| Rule | Execution |
| --- | --- |
| Buy and hold | Buy the first asset at the first selected close and hold it. |
| Trend | Compare the prior close of the first asset with the simple mean of the preceding N closes, including that prior close. Invest fully at the next close when above the average. Otherwise move to cash. |
| Two-asset mix | Invest at the chosen weights at the first close. If enabled, restore weights on the first shared close of each new calendar month, quarter or year. |
| Benchmark | Buy and hold the benchmark using the same fees and dates. The benchmark is an investable comparison. |

A trend signal observed Monday can first trade at Tuesday’s close, assuming both are shared sessions. Its first return is Tuesday close to Wednesday close. Earlier available observations can initialize the moving average. Without sufficient prior history the strategy waits in cash. When there is no time for a full signal and one subsequent return, shorten the trend window or load longer history.

### Fees and results

Trading cost applies separately to each purchase and sale. Five basis points is 0.05%. A purchase with budget B and cost rate c buys B / (1 + c) of exposure. A rebalance solves for the post-fee value that funds the target holdings plus the costs of all trades. An optional annual fee reduces invested balances each interval by applying a retention factor of (1 − annual fee) raised to elapsed calendar days divided by 365.2425.

**Return** is ending value divided by the initial budget minus one. **Drawdown** is the most negative decline from a prior peak, including starting cash before entry charges. **Fees** sum the modeled trading costs and annual charges. **Orders** count individual purchases and sales. The simulator assumes fills at the adjusted closing level without volume limits, taxes or additional spreads. Market history may already reflect fund expenses. Enter only additional annual charges to avoid double counting.

## Deposit timing

Both schedules start with the entire budget in cash on the first date and buy the first asset only. One spends it immediately. The other divides the same amount into 2–120 weekly or monthly budgets, including fees, with the first order on day one. Remaining cash stays in the account and earns zero.

The simulator divides amounts in hundredths of a currency unit, assigning leftover hundredths to earlier orders. This precision also applies to currencies normally quoted without decimals. A monthly schedule keeps the original day of month, clamping to shorter month ends. A missing trading day moves an order to the next common session. Orders landing together are combined. A window ending before the final installment is rejected. This comparison assumes the money is already available and cannot model paychecks that arrive later.

## Retirement Monte Carlo

Grove simulates 2,000 paths in today’s USD, independently of the price histories above. Input return is the arithmetic mean of nominal annual simple returns before additional fees. Volatility is their annual standard deviation. Both are entered as percentages. Inflation and fees stay fixed.

For fractional mean m and volatility s, log variance is `v = ln(1 + (s / (1 + m))²)`. The gross factor for a year is `exp(ln(1 + m) − v / 2 + √v × Z)`, with Z a standard normal draw. A seeded generator and Box–Muller transform produce repeatable draws. Changing the seed selects a different sample. Keeping it fixed preserves the same shocks across comparable runs.

- During saving years, the beginning balance grows by the gross factor multiplied by (1 − fee) / (1 + inflation). Annual saving is added at year-end.
- During retirement, subtract the annual withdrawal at the beginning of each year, flooring the balance at zero. The remainder grows by the same real factor. Setting saving years to zero starts withdrawals immediately.
- The chart shows the 10th, 50th and 90th percentiles across paths at each year. Interpolation between adjacent ranked balances is linear. A percentile curve can follow different paths over time.
- **Ended at zero** counts paths with no terminal balance. **Missed spending** counts paths unable to pay at least one full withdrawal. A final withdrawal that uses the balance exactly causes depletion without a shortfall.

These frequencies describe the chosen assumptions. The model omits changing inflation, taxes, pensions, unusual expenses, changing asset allocations and correlations between annual returns. Rerun with different inputs and sample seeds. Past outcomes and simulated percentiles do not establish future performance or a safe withdrawal amount.

## Verify the calculations

From the project root, run `node --test tests/simulate.test.mjs`. The tests run offline and include known price paths, signal timing, both sides of rebalancing costs, calendar edge cases, matched deposits and deterministic retirement cash flows.
