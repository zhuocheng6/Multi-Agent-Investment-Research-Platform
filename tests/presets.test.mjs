import test from "node:test";
import assert from "node:assert/strict";
import {
  accountsFor, amountKeys, blankFor, defaultSetup, legacySetup, maxExtras, scenarioFor,
} from "../web/presets.mjs";
import {exposure, plan, readPlanFile, writePlanFile} from "../web/plan.mjs";

const basic = ["cash", "managed", "bonds"];
const ira = ["roth", "traditional", "sep"];
const ids = setup => accountsFor(setup).map(a => a.id);
const sum = values => values.reduce((acc, n) => acc + n, 0);
const custom = {
  preset:"general",
  labels:{cash:"Reserve", managed:"Core & growth", bonds:"Fixed income"},
  extra:["House fund", "Second brokerage"],
};

test("general plans start with three roles and no provider rules", () => {
  assert.deepEqual(ids(), basic);
  const {setup, fields} = scenarioFor("general", false);
  assert.deepEqual(setup, defaultSetup);
  assert.deepEqual(fields, blankFor());
  assert.equal(fields.investPct, "0");
  assert.ok(!("iraRoom" in fields));
  assert.ok(!Object.keys(fields).some(k => k.startsWith("add_")));
  const p = plan({...fields, cash:"6.01", expenses:"1", investPct:"100"});
  assert.deepEqual(p.deposits, {cash:-1, managed:1, bonds:0});
  assert.deepEqual(p.warnings, []);
});

test("demo plans are independent, funded and valid for all presets", () => {
  for (const name of ["general", "retirement", "wealthfront"]) {
    const {setup, fields} = scenarioFor(name, true);
    const p = plan(fields, setup);
    assert.deepEqual(p.errors, []);
    assert.ok(p.earmarked > 0 && p.flexible > 0);
    assert.deepEqual(readPlanFile(writePlanFile(fields, setup, true)), {setup, fields, example:true});
    const fresh = scenarioFor(name, false);
    assert.deepEqual(fresh.setup.extra, []);
    for (const key of amountKeys(accountsFor(fresh.setup))) assert.equal(fresh.fields[key], "0");
  }
});

test("retirement plans apply the combined regular IRA room separately from SEP", () => {
  const {setup, fields} = scenarioFor("retirement", false);
  assert.deepEqual(ids(setup), [...basic, ...ira]);
  const values = {...fields, cash:"6", expenses:"1", newMoney:"15.01", investPct:"100",
    iraRoom:"10", add_roth:"6", add_traditional:"4", add_sep:"5"};
  const p = plan(values, setup);
  assert.deepEqual(p.errors, []);
  assert.equal(p.earmarked, 1500);
  assert.equal(p.flexible, 1);
  assert.ok(!p.warnings.some(w => w.includes("to open")));
  const invalid = plan({...values, iraRoom:"9.99"}, setup);
  assert.match(invalid.errors.join(" "), /combined/);
  assert.equal(invalid.spending, 0);
  assert.equal(invalid.deposits.cash, 1501);
});

test("custom accounts retain labels, balances and fixed deposits after a round trip", () => {
  const fields = {...blankFor(custom), cash:"6", expenses:"1", newMoney:"1.07",
    investPct:"100", managedPct:"50", extra0:"2", extra1:"3", add_extra0:"0.07", add_extra1:"0.01"};
  const saved = readPlanFile(writePlanFile(fields, custom, false));
  assert.deepEqual(saved, {setup:custom, fields, example:false});
  const p = plan(saved.fields, saved.setup);
  assert.deepEqual(p.rows.map(r => r.label), [...Object.values(custom.labels), ...custom.extra]);
  assert.deepEqual(p.deposits, {cash:0, managed:50, bonds:49, extra0:7, extra1:1});
  assert.deepEqual(p.rows.slice(3).map(r => r.after), [207, 301]);
  assert.equal(sum(Object.values(exposure(p, 60, 50))), 99);
  const over = plan({...fields, add_extra1:"1.01"}, custom);
  assert.match(over.errors.join(" "), /budget/);
  assert.deepEqual(over.deposits, {cash:107, managed:0, bonds:0, extra0:0, extra1:0});
});

test("the maximum number of extra accounts conserves cents across all presets", () => {
  const extra = Array.from({length:maxExtras}, (_, i) => "Additional " + i);
  for (const preset of ["general", "retirement", "wealthfront"]) {
    const setup = {preset, labels:{}, extra};
    const fields = {...blankFor(setup), cash:"10.21", expenses:"1", newMoney:"2.32",
      investPct:"73", managedPct:"37"};
    for (let i=0; i<maxExtras; i++) {
      fields["extra"+i] = "1.01";
      fields["add_extra"+i] = "0.03";
    }
    const p = plan(fields, setup);
    assert.deepEqual(p.errors, []);
    assert.equal(p.earmarked, maxExtras * 3);
    assert.equal(p.total, 1253 + 101 * maxExtras);
    assert.equal(sum(Object.values(p.deposits)), 232);
    assert.equal(sum(p.rows.map(r => r.after)), p.total);
    assert.ok(p.rows.every(r => Number.isSafeInteger(r.after) && r.after >= 0));
  }
});

test("a v1 file retains its original Wealthfront balances and rules when re-saved as v2", () => {
  // Keep this fixture independent of the current preset and field generators.
  const fields = {
    cash:"6", newMoney:"3.01", expenses:"1", outside:"0", upcoming:"0", debt:"0", iraRoom:"2",
    managed:"0", bonds:"0", ladder:"0", brokerage:"10", sp:"0", nasdaq:"0", roth:"0",
    traditional:"0", sep:"0", college:"0", custodial:"13.55", add_ladder:"1", add_brokerage:"0",
    add_sp:"0", add_nasdaq:"0", add_roth:"2", add_traditional:"0", add_sep:"0", add_college:"0",
    add_custodial:"0", months:"6", investPct:"100", managedPct:"100",
  };
  const loaded = readPlanFile(JSON.stringify({version:1, fields, example:false}));
  assert.deepEqual(loaded.setup, legacySetup);
  const text = writePlanFile(loaded.fields, loaded.setup, loaded.example);
  assert.deepEqual(JSON.parse(text), {version:2, setup:legacySetup, fields, example:false});
  const p = plan(loaded.fields, loaded.setup);
  assert.equal(p.total, 3256);
  assert.equal(p.deposits.managed, 1);
  assert.match(p.warnings.join(" "), /Bond Ladder.*500/);
});

test("invalid names, account types and reserved keys cannot define accounts", () => {
  const file = {version:2, example:false, fields:blankFor()};
  for (const overrides of [
    {preset:"constructor"}, {preset:"__proto__"}, {preset:"unknown"}, {labels:[]},
    {labels:{roth:"Extra"}}, {labels:{["__proto__"]:"Other"}}, {labels:{cash:"  "}},
    {labels:{managed:"<b>Core</b>"}}, {labels:{cash:"Reserve", bonds:" reserve "}},
    {extra:null}, {extra:[123]}, {extra:["A\nB"]}, {extra:["A".repeat(37)]},
    {extra:["Duplicate","DUPLICATE"]}, {extra:[" core PORTFOLIO "]},
    {extra:[{id:"cash", label:"Custom"}]}, {extra:["<script>"]},
    {extra:Array.from({length:maxExtras+1}, (_, i) => "Account " + i)},
  ]) {
    const setup = {...defaultSetup, ...overrides};
    assert.throws(() => accountsFor(setup));
    assert.throws(() => readPlanFile(JSON.stringify({...file, setup})));
  }
});

test("malformed files and mismatched account fields fail validation", () => {
  const fields = blankFor(custom);
  const file = {version:2, example:false, setup:custom, fields};
  for (const override of [
    {setup:{...custom,opening:{managed:10}}}, {metadata:"private"}, {version:3}, {version:"2"}, {version:1}, {example:0}, {setup:null}, {setup:defaultSetup},
    {fields:[]}, {fields:{...fields, add_extra0:undefined}}, {fields:{...fields, extra2:"0"}},
    {fields:{...fields, extra1:{}}}, {fields:{...fields, extra0:"0.001"}},
    {fields:{...fields, add_extra0:"-1"}}, {fields:{...fields, cash:" ".repeat(17)+"0"}},
    {fields:{...fields, ["__proto__"]:"0"}}, {fields:{...fields, months:"25"}},
  ]) assert.throws(() => readPlanFile(JSON.stringify({...file, ...override})));
  assert.throws(() => writePlanFile(fields, defaultSetup, false));
  assert.throws(() => writePlanFile(fields, custom, "false"));
});

test("plan files preserve the currency and restrict US templates to USD", () => {
  for (const currency of ["USD","EUR","GBP","CAD","AUD","JPY","HKD","INR"]) {
    const setup={...custom,currency};
    const fields={...blankFor(setup),cash:"101.01"};
    const saved=readPlanFile(writePlanFile(fields,setup,false));
    assert.deepEqual(saved,{setup,fields,example:false});
    assert.equal(plan(saved.fields,saved.setup).total,10101);
  }
  for (const currency of [null,1,"","XYZ","usd",["EUR"]]) {
    assert.throws(()=>accountsFor({...custom,currency}));
  }
  for (const preset of ["wealthfront","retirement"]) {
    assert.throws(()=>accountsFor({...defaultSetup,preset,currency:"EUR"}));
  }
});
