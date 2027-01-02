import test from "node:test";
import assert from "node:assert/strict";
import {cents, exposure, installments, plan as calculatePlan, replay, suggestSplit} from "../web/plan.mjs";
import {accountsFor, blankFor, legacySetup, scenarioFor} from "../web/presets.mjs";

const accounts=accountsFor(legacySetup), blank=blankFor(legacySetup);
const example=scenarioFor("wealthfront",true).fields;
const plan=fields=>calculatePlan(fields,legacySetup);

const calculate = fields => plan({...blank, ...fields});
const funded = {cash:"10000", expenses:"1000", months:"2", investPct:"100"};
const sum = values => values.reduce((a, b) => a + b, 0);

function checkBalances(p) {
  assert.equal(p.rows.length, accounts.length);
  assert.equal(sum(p.rows.map(r=>r.before)) + p.v.newMoney, p.total);
  assert.equal(sum(p.rows.map(r=>r.after)), p.total);
  assert.equal(sum(Object.values(p.deposits)), p.v.newMoney);
  assert.equal(p.rows[0].after, p.available - p.spending);
  for (const r of p.rows) {
    assert.ok(Number.isSafeInteger(r.after) && r.after >= 0);
    assert.equal(r.after, r.before + r.change);
    if (r.id !== "cash") assert.ok(r.change >= 0);
  }
}

test("money is exact to the cent, bounded and nonnegative", () => {
  assert.equal(cents(" 0.29 "), 29);
  assert.equal(cents("2.5"), 250);
  assert.equal(cents("999999999.99"), 99999999999);
  for (const v of ["", " ", "-1", "1.001", "1e5", "1,000", "1000000000", null, NaN, Infinity])
    assert.throws(()=>calculate({expenses:v}));
});

test("require whole months and percentages within range", () => {
  for (const months of ["0", "25", "2.5", ""]) assert.throws(()=>calculate({months}));
  for (const key of ["investPct", "managedPct"])
    for (const v of ["-1", "101", "40.5", "", "1e1"]) assert.throws(()=>calculate({[key]:v}));
});

test("example allocates remaining dollars after reserve and elective deposits", () => {
  const p = plan(example);
  assert.deepEqual(p.errors, []);
  assert.deepEqual([p.emergency, p.reserve, p.spending, p.earmarked, p.flexible],
    [1800000, 2500000, 2500000, 500000, 2000000]);
  assert.deepEqual([p.deposits.cash, p.deposits.managed, p.deposits.bonds, p.deposits.roth],
    [-700000, 1500000, 500000, 500000]);
  assert.equal(p.total, 7000000);
  checkBalances(p);
});

test("outside emergency savings never offset upcoming expenses or debt", () => {
  const p = calculate({...funded, outside:"25000", upcoming:"2000", debt:"3000", investPct:"60"});
  assert.equal(p.offset, 200000);
  assert.equal(p.reserve, 500000);
  assert.equal(p.budget, 300000);
  assert.equal(p.rows[0].after, 700000);
  checkBalances(p);
});

test("cash shortfalls never liquidate investments or borrow from future deposits", () => {
  const p = calculate({...funded, expenses:"7000", newMoney:"1500", managed:"30000", roth:"5000"});
  assert.equal(p.gap, 250000);
  assert.equal(p.spending, 0);
  assert.equal(p.deposits.cash, 150000);
  checkBalances(p);
});

test("missing essentials, insufficient budget or IRA overage keep the full deposit in cash", () => {
  const requested = {...funded, newMoney:"500", add_roth:"300", add_traditional:"400", iraRoom:"700"};
  for (const [fields, message] of [
    [{expenses:"0"}, /essentials/],
    [{investPct:"5"}, /budget/],
    [{iraRoom:"699.99"}, /combined/]
  ]) {
    const p = calculate({...requested, ...fields});
    assert.match(p.errors.join(" "), message);
    assert.equal(p.spending, 0);
    assert.equal(p.flexible, 0);
    assert.equal(p.deposits.cash, 50000);
    checkBalances(p);
  }
  const p = calculate({...requested, add_sep:"150", roth:"20000"});
  assert.deepEqual(p.errors, []);
  assert.equal(p.earmarked, 85000);
  assert.equal(p.deposits.traditional, 40000);
  assert.equal(p.warnings.filter(w=>w.includes("eligibility")).length, 3);
  checkBalances(p);
});

test("account minimum warnings distinguish opening from additional deposits", () => {
  const fields = {...funded, add_ladder:"499.99", add_sp:"5000", add_custodial:"10"};
  const opened = calculate(fields);
  assert.match(opened.warnings.join(" "), /Bond Ladder.*500.*open/);
  assert.match(opened.warnings.join(" "), /child/);
  assert.ok(!opened.warnings.some(w=>w.includes("S&P")));
  const existing = calculate({...fields, ladder:"550", add_ladder:"99.99"});
  assert.match(existing.warnings.join(" "), /Bond Ladder.*100.*additional/);
  assert.ok(!calculate({...fields, ladder:"550", add_ladder:"100"}).warnings.some(w=>w.includes("Ladder")));
  checkBalances(existing);
});

test("suggested split counts existing taxable balances, excluding cash and elective deposits", () => {
  const p = plan(example);
  assert.deepEqual(suggestSplit(p, 80, 60), {managedPct:70, achievedPct:60, minPct:25, maxPct:75});
  assert.deepEqual(p, plan(example));
});

test("unreachable stock targets direct all flexible funds to the nearer endpoint without sales", () => {
  const p = plan(example);
  assert.deepEqual(suggestSplit(p, 80, 0), {managedPct:0, achievedPct:25, minPct:25, maxPct:75});
  assert.deepEqual(suggestSplit(p, 80, 100), {managedPct:100, achievedPct:75, minPct:25, maxPct:75});
});

test("suggested stock weights use the actual cent-rounded deposit at a whole slider setting", () => {
  const fields = {...funded, cash:"2001.01"};
  const suggestion = suggestSplit(calculate(fields), 51, 13);
  // The continuous solution is 25.49%, but 26 cents is closer to the ideal 25.75 cents.
  assert.equal(suggestion.managedPct, 26);
  assert.equal(suggestion.achievedPct, 26*51/101);
  const p = calculate({...fields, managedPct:suggestion.managedPct});
  assert.equal(p.deposits.managed, 26);
  assert.equal(p.deposits.bonds, 75);
});

test("suggested splits require a valid plan, positive budget and usable stock percentages", () => {
  const p = plan(example);
  for (const bad of [null, {}, plan(blank), calculate({...funded, investPct:"0"}), {...p, errors:["error"]}])
    assert.equal(suggestSplit(bad, 80, 60), null);
  assert.equal(suggestSplit(p, 0, 20), null);
  for (const value of [-1, 101, "50", NaN, 0.5]) {
    assert.equal(suggestSplit(p, value, 50), null);
    assert.equal(suggestSplit(p, 80, value), null);
  }
});

test("stock and bond proxies cover only flexible deposits, conserving even odd cents", () => {
  const p = plan(example);
  assert.deepEqual(exposure(p, 80, 60), {VTI:720000, VXUS:480000, BND:800000});
  for (const n of [-1, 101, 10.1, NaN]) assert.throws(()=>exposure(p, n, 50));
  for (const investPct of [0, 33, 100]) for (const managedPct of [0, 67, 100]) {
    const small = calculate({...funded, cash:"2000.07", investPct, managedPct});
    checkBalances(small);
    assert.equal(sum(Object.values(exposure(small, 75, 55))), small.flexible);
  }
});

test("pacing preserves every cent, including amounts smaller than the installment count", () => {
  assert.deepEqual(installments(101, 3), [34, 34, 33]);
  assert.deepEqual(installments(2, 6), [1, 1, 0, 0, 0, 0]);
  for (const n of [1, 3, 6, 12]) for (const amount of [0, 1, 987654321]) {
    const schedule = installments(amount, n);
    assert.equal(schedule.length, n);
    assert.equal(sum(schedule), amount);
  }
  for (const args of [[10, 2], [10, 0], [-1, 3], [1.1, 3], [Infinity, 3]])
    assert.throws(()=>installments(...args));
});

const allocation = {VTI:7500, BND:2500, VXUS:0};
function history(values) {
  const series = values.map((value, i)=>({date:"2026-01-0" + [5, 7, 8, 9][i], value}));
  return {stale:false, periods:{"1M":{start:series[0].date, end:series.at(-1).date, series}}};
}
const market = () => ({VTI:history([100, 120, 80, 110]), BND:history([100, 100, 100, 100])});

test("buy-and-hold replay uses combined portfolio peaks, ignoring zero allocations", () => {
  const result = replay(allocation, market(), "1M");
  assert.equal(result.principal, 10000);
  assert.equal(result.change, 750);
  assert.ok(Math.abs(result.drawdown - (8500 / 11500 - 1)) < 1e-12);
  assert.equal(replay({VTI:0}, market(), "1M"), null);
});

test("replay refuses stale, missing, misaligned and invalid price histories", () => {
  assert.equal(replay(allocation, market(), "3M"), null);
  assert.equal(replay(allocation, {VTI:market().VTI}, "1M"), null);
  for (const mutate of [
    (p, item)=>item.stale = true,
    p=>p.start = "2026-01-02",
    p=>p.end = "2026-01-08",
    p=>p.series.splice(1, 1),
    p=>p.series[1].date = "2026-01-06",
    ...[0, -1, NaN, Infinity, null].map(value=>p=>p.series[1].value = value),
  ]) {
    const data = market();
    mutate(data.BND.periods["1M"], data.BND);
    assert.equal(replay(allocation, data, "1M"), null);
  }
});

test("even a one-fund replay needs ordered dates, matching endpoints and a $100 base", () => {
  for (const mutate of [
    p=>p.series = null,
    p=>p.series = [],
    p=>p.series[1] = null,
    p=>p.start = "2026-01-02",
    p=>p.end = "2026-01-12",
    p=>p.series[1].date = "2026-01-03",
    p=>p.series[1].date = p.series[0].date,
    p=>p.series[0].value = 99,
  ]) {
    const data = market();
    mutate(data.VTI.periods["1M"]);
    assert.equal(replay({VTI:10000}, data, "1M"), null);
  }
  assert.equal(replay({VTI:10000}, {VTI:history([100])}, "1M"), null);
});

test("saved plan files round trip and refuse invalid, missing or unexpected fields",async()=>{
  const {readPlanFile}=await import("../web/plan.mjs");
  const saved={example:true,fields:example,setup:legacySetup};
  const save=fields=>JSON.stringify({version:1,example:true,fields});
  assert.deepEqual(readPlanFile(save(example)),saved);
  for (const fields of [{},{...blank,cash:"-50"},{...blank,other:"x"},{...example,cash:[]},{...blank,expenses:null}])
    assert.throws(()=>readPlanFile(save(fields)));
  assert.throws(()=>readPlanFile("not a plan"));
});
