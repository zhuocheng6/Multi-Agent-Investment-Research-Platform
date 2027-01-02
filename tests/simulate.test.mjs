import {test} from "node:test";
import assert from "node:assert/strict";
import {alignHistory, backtest, compareTiming, exampleHistory, retirement} from "../web/simulate.mjs";

function near(value, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(value - expected) < tolerance, value + " should equal " + expected);
}
const date = i => new Date(Date.UTC(2024, 0, 29 + i)).toISOString().slice(0, 10);
const market = (a, b = [], m = []) => ({
  currency: "USD", names: ["A", "B", "Index"],
  rows: a.map((v, i) => ({date: date(i), a: v, b: b[i] ?? 100, m: m[i] ?? 100}))
});
const options = {initial: 100, cost: 0, fee: 0, lookback: 2};
const report = (symbol, currency = "CAD") => ({
  symbol, currency, stale: false, as_of: date(4),
  periods: {"5Y": null, "3Y": {series: [0, 1, 2, 3, 4].map(i => ({date: date(i), value: 10 + i}))}}
});

test("native prices require common observed dates and currencies", () => {
  const source = [report("A"), report("B"), report("M")];
  source[1].periods["3Y"].series.splice(2, 1);
  const aligned = alignHistory(source);
  assert.equal(aligned.currency, "CAD");
  assert.deepEqual(aligned.rows.map(r => r.date), [date(0), date(1), date(3), date(4)]);
  assert.equal(aligned.rows[2].b, 13);
  assert.throws(() => alignHistory([...source.slice(0, 2), report("M", "USD")]), /same quote/);
  source[0].stale = true;
  assert.throws(() => alignHistory(source), /Fresh/);
});

test("explicit base requires every series in that currency and preserves FX dates", () => {
  const first = {...report("7203.T"), native_currency: "JPY", fx_dates: {"JPYUSD=X": date(3)}};
  const reports = [first, report("B"), report("M")];
  assert.deepEqual(alignHistory(reports, "CAD").fx, ["JPYUSD=X " + date(3)]);
  assert.throws(() => alignHistory(reports, "USD"), /base currency/);
});

test("declines malformed data, stale endpoints and insufficient windows", () => {
  const first = report("A");
  const source = [first, report("B"), report("M")];
  first.as_of = date(5);
  assert.throws(() => alignHistory(source), /dates/);
  first.as_of = date(4);
  first.periods["3Y"].series[1].value = 0;
  assert.throws(() => alignHistory(source), /Invalid/);
  first.periods["3Y"].series[1] = {date: date(0), value: 1};
  assert.throws(() => alignHistory(source), /Invalid/);
  const test = market([2, 3, 4, 5]);
  assert.throws(() => backtest(test, {...options, start: date(3), end: date(2)}), /start date/);
  assert.throws(() => backtest(test, {...options, end: date(5)}), /within/);
  assert.throws(() => backtest(test, {...options, fee: -1}), /annual fee/);
  assert.throws(() => backtest(test, {...options, lookback: 150}), /history/);
  test.rows[3].date = date(30);
  assert.throws(() => backtest(test, options), /missing/);
});

test("net returns include the full peak-to-trough decline and independent benchmark", () => {
  const prices = market([100, 120, 60, 110], [], [50, 40, 45, 55]);
  const [hold, , , index] = backtest(prices, options).lines;
  near(hold.ending, 110);
  near(hold.change, 0.1);
  near(hold.drawdown, -0.5);
  near(index.change, 0.1);
  near(index.drawdown, -0.2);
});

test("trend buys and sells one close after the signal, never on the observed move", () => {
  // Jan 30 above average. Buy Jan 31 after the jump. Sell Feb 2 after Feb 1 decline.
  const prices = market([100, 110, 220, 110, 55, 110]);
  const result = backtest(prices, options);
  const trend = result.lines[1];
  assert.equal(result.warmup, 2);
  assert.deepEqual(trend.series.map(p => p.value), [100, 100, 100, 50, 25, 25]);
  assert.equal(trend.orders, 2);
  const later = backtest(prices, {...options, start: date(2)});
  assert.equal(later.warmup, 0);
  assert.deepEqual(later.lines[1].series, trend.series.slice(2));
  const short = backtest(prices, {...options, end: date(3)});
  assert.deepEqual(short.lines[1].series, trend.series.slice(0, 4));
  const net = backtest(prices, {...options, cost: 0.01}).lines[1];
  near(net.ending, 100 / 1.01 * 0.25 * 0.99);
});

test("monthly mix resets at first common close and pays both legs", () => {
  const prices = market([100, 100, 100, 200, 100]);
  const mix = settings => backtest(prices, {...options, weight: 0.5, ...settings}).lines[2];
  near(mix({rebalance: 0}).ending, 100);
  near(mix({rebalance: 3}).ending, 100);
  near(mix({rebalance: 1}).ending, 112.5);
  const net = mix({rebalance: 1, cost: 0.01});
  near(net.ending, 0.75 * (150 - 50 * 0.01) / 1.01);
  near(net.fees, (1 + 0.5) / 1.01);
  assert.equal(net.orders, 4);
  near(mix({rebalance: 1, weight: 1}).ending, 100);
  near(mix({rebalance: 1, weight: 0}).ending, 100);
});

test("annual expenses use elapsed calendar time and leave idle cash intact", () => {
  const prices = market(Array(367).fill(100));
  const [buy, trend] = backtest(prices, {...options, fee: 0.02}).lines;
  near(buy.ending, 100 * 0.98 ** (366 / 365.2425));
  near(buy.fees, 100 - buy.ending);
  near(trend.fees, 0);
  near(trend.ending, 100);
  const flat = backtest(market(Array(260).fill(0.1)));
  assert.equal(flat.lines[1].orders, 0);
});

test("monthly budgets anchor on the original day and fully match lump-sum principal", () => {
  const prices = market(Array(68).fill(10));
  // Jan 31 -> Feb 29 -> Mar 31. Move the last order forward to Apr 1.
  prices.rows = prices.rows.filter(p => p.date !== "2024-03-31");
  const result = compareTiming(prices, {...options, start: "2024-01-31", count: 3, cost: 0.01});
  assert.deepEqual(result.schedule, [
    {date: "2024-01-31", cents: 3334}, {date: "2024-02-29", cents: 3333}, {date: "2024-04-01", cents: 3333}
  ]);
  for (const line of result.lines) near(line.ending, 100 / 1.01);
  assert.throws(() => compareTiming(prices, {...options, count: 4}), /longer window/);
  assert.throws(() => compareTiming(prices, {...options, initial: 0.01, count: 3}), /per installment/);
});

test("weekly installments keep uninvested cash in the balance and buy at the close", () => {
  const prices = market([10, 10, 10, 10, 10, 10, 10, 5, 10]);
  const [lump, recurring] = compareTiming(prices, {...options, frequency: "week", count: 2}).lines;
  near(lump.ending, 100);
  near(lump.drawdown, -0.5);
  near(recurring.ending, 150);
  near(recurring.drawdown, -0.25);
});

test("offline history is repeatable and identified as synthetic", () => {
  const source = exampleHistory();
  assert.ok(source.example);
  assert.deepEqual(source.rows.at(-1), exampleHistory().rows.at(-1));
  assert.equal(backtest(source).lines.length, 4);
});

const flat = {initial: 100, saving: 20, spend: 60, saveYears: 1, retireYears: 2,
  mean: 0, volatility: 0, inflation: 0, fee: 0, paths: 10};
test("exact final withdrawal counts as depletion without a spending shortfall", () => {
  const result = retirement(flat);
  assert.deepEqual(result.series.map(q => q.median), [100, 120, 60, 0]);
  assert.equal(result.depletion, 1);
  assert.equal(result.shortfall, 0);
  const retired = retirement({...flat, saveYears: 0});
  assert.equal(retired.shortfall, 1);
  assert.equal(retired.depletion, 1);
  assert.equal(retired.series.at(-1).low, 0);
});

test("retirement arithmetic compounds after withdrawals, before saving, in real terms", () => {
  const result = retirement({...flat, mean: 0.1, fee: 0.01, inflation: 0.03});
  const growth = 1.1 * 0.99 / 1.03;
  near(result.series[1].median, 100 * growth + 20);
  near(result.series[2].median, (100 * growth + 20 - 60) * growth);
});

test("Monte Carlo paths repeat by seed and percentiles stay ordered", () => {
  const config = {seed: 7, paths: 400};
  const a = retirement(config);
  assert.deepEqual(a, retirement(config));
  assert.notDeepEqual(a, retirement({...config, seed: 8}));
  for (const q of a.series) assert.ok(q.low >= 0 && q.low <= q.median && q.median <= q.high);
  assert.ok(a.depletion > 0 && a.depletion < 1);
  assert.throws(() => retirement({paths: 5001}));
  assert.throws(() => retirement({mean: Infinity}));
  assert.throws(() => retirement({retireYears: 0}));
  assert.throws(() => retirement({saving: -5}));
  assert.throws(() => retirement({seed: 1.2}));
});
