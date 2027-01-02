# Holdings and paper portfolios

Choose **Portfolio** to see two independent workspaces. The starting positions, fund compositions and paper prices are fictional. The holdings tools run in your browser without a brokerage connection. Editing a position or recording a paper trade leaves the allocation planner unchanged.

Use account nicknames. Remove personal identifiers before importing a broker statement. Reloading clears your entries and restores the example. Save positions with **Export CSV** and the paper ledger with **Save paper file**. The planner’s own save button covers planner inputs only. Files are unencrypted. Keep them outside the repository and off shared devices.

## Import a snapshot

Choose **Start empty** and **Add holding** for manual entry. Alternatively, use **Import CSV** with the [holdings template](../examples/holdings.csv). Start from positions valued on the same day. Files must be UTF-8, comma-separated and at most 2 MB. Use one header row and up to 1,000 positive positions. Quote fields containing commas, and double embedded quotes.

```csv
Account,Symbol,Asset Class,Market Value,Currency,USD Rate
"Main, taxable",FERN,Stocks,"7,000.00",USD,1
Retirement,RILL,Bonds,8000,USD,1
Savings,CASH,Cash,1000,CAD,0.72
```

| Column | Interpretation |
| --- | --- |
| Account | A short account nickname. Matching labels are combined. Set a fallback name under **CSV format & import options** if the file lacks one. |
| Symbol | A unique identifier of up to 24 characters, starting with a letter or digit. Periods, hyphens, slashes and colons are supported. Use CASH for uninvested currency. Add an exchange suffix when two listings share a ticker. |
| Asset Class | Stocks, Bonds, Cash or Other. Unrecognized labels and unspecified fund categories become Other. Use **Edit** to review and reclassify. |
| Market Value | Value in the row's currency, with up to six decimals. Positive long positions only. |
| Currency | A three-letter code. Blank means USD. Check this assumption for broker files. |
| USD Rate | US dollars for one unit of the row's currency, up to eight decimals. For USD use 1 or leave blank. For all other currencies supply your own rate. The example's CAD rate is fictional. |

The tool rounds each converted position to the nearest US cent before aggregation. It never retrieves exchange rates. If the broker has already converted a position to USD, report USD and rate 1 for that row. Verify conversions and classifications against your own statement.

### Broker variations

See the fictional [Fidelity-style](../examples/fidelity-style.csv) and [Schwab-style](../examples/schwab-style.csv) exports. Header matching ignores case, punctuation and spaces. A short preamble before the symbol header is allowed.

- **Symbol** also accepts Ticker. A trailing double asterisk is removed. Cash & Cash Investments becomes CASH.
- **Account** also accepts Account Name and Portfolio. A separate Account Number is replaced with a numbered suffix per file. A number embedded in the account name itself remains visible.
- **Asset Class** also accepts Asset, Security Type and Category. A generic ETF label stays Other. A broker's Type field can describe a trading arrangement and is ignored.
- **Market Value** also accepts Current Value, Mkt Val, Mkt Val (Market Value), Mkt Value, Value and Market Value USD. Missing values can use Quantity, Qty, Qty (Quantity) or Shares multiplied by Price, Last Price or Unit Price.
- **Currency** also accepts Currency Code and CCY. **USD Rate** also accepts FX and USD Per Unit.

Unsupported rows, malformed quoting or invalid amounts stop the import. Remove pending transactions, disclosures, short positions and unusual summary lines before retrying. Common account totals are skipped. Verify the result against your broker. A CSV is a value snapshot. Shares, purchase prices, tax lots and statement dates are not carried into the positions export.

Import replaces the current snapshot by default. To combine accounts, check **Add to existing holdings** under import options. Use distinct account nicknames across files. Appending never deduplicates positions. Target percentages, extra cash, review thresholds and constituent files reset on import. Exports quote fields and prefix spreadsheet formula-like labels with an apostrophe.

## Review exposures

Allocation uses the four asset classes above. Duplicate tickers combine values across different account names. Ticker concentration includes the largest one and three non-CASH symbols as shares of total portfolio value. For example, a 20% review threshold highlights a 21% holding. A fund ticker can represent many individual issuers. The threshold is a user choice, independent of any appropriate risk level.

Upload the optional [constituent template](../examples/constituents.csv) under **Inside your funds**.

```csv
Fund,Constituent,WeightPct
FERN,LEAF,40
FERN,PINE,15
MOSS,LEAF,25
MOSS,PINE,20
```

Use weights from one date expressed in percentage points. A value of 5 represents 5%. Each constituent appears once per fund and each fund's total must be at most 100%. Up to 75 held funds can be compared in one file. The example above has 55% and 45% coverage. Known overlap equals the sum of each matching constituent's smaller weight, or 25% + 15% = 40%. Unreported holdings can raise that value. Grove does not rescale partial lists to 100%, expand nested funds, estimate new weights or retrieve fund holdings.

## Test a rebalance

Enter a target for every asset class, totaling 100%, and any new cash available. Each percentage can have two decimal places. The resulting target includes the contribution. **New money only** spreads that deposit across positive gaps in proportion to their size. An overweight class receives nothing. Remaining gaps show what the deposit cannot fix. Uncheck the option to model buying, selling and using existing cash. Cent remainders go to the largest fractional allocations. The proposed changes always sum to the contribution.

These are asset-class dollar changes. Choose accounts, eligible instruments and any tax lots separately. Review restrictions, taxes, costs and minimum orders. There is no automatic execution.

## Keep a paper ledger

1. Open **Paper trading**, choose **New portfolio**, then enter a name, opening date and USD starting cash.
2. For **Buy** or **Sell**, enter the execution date, symbol, shares, USD price and fee. Fractional shares support six decimals. Prices and fees support cents. Cash and share balances cannot go negative.
3. Use **Mark** to update an open position's valuation without a trade. Enter a date, symbol and manual USD price. The last price date appears for every open position.
4. Check the ledger, with the most recent event first. **Undo last event** removes just the latest entry. Save the file before opening another paper portfolio.

The position basis is the sum of purchase costs and buy fees less proportional average basis released on previous sales. Realized gains use sale proceeds after fees. Unrealized gains compare the current marked value to the remaining basis. The ledger tracks portfolio value after each event as cash plus marked positions. Return is that value divided by starting cash minus one. Marks for untouched symbols carry forward. The series has no prices between events, no additional contributions or withdrawals, and no automatic dividends, splits, taxes, interest, exchange-rate changes or slippage. Supply manual prices consistently. A paper return is a simulation.

**Save paper file** writes a separate, unencrypted JSON file. Keep one per scenario. **Open paper file** validates and replays each event chronologically, including multiple events on a single date. A valid file has exactly these fields. A Mark event uses an empty shares string and fee "0".

```json
{
  "version": "grove-paper-1",
  "name": "Example",
  "start": "2025-01-02",
  "opening": "10000",
  "events": [
    {"date":"2025-01-03","action":"Buy","symbol":"FERN","shares":"10","price":"100","fee":"0"},
    {"date":"2025-02-03","action":"Mark","symbol":"FERN","shares":"","price":"105","fee":"0"}
  ]
}
```

The file supports up to 2,500 events. Saved totals are omitted and recalculated on import. To check the offline calculations, run `node --test tests/holdings.test.mjs` at the repository root.
