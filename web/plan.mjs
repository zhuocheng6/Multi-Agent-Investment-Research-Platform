// All money in the model is integer US cents. Only the form uses dollar strings.
import {accountsFor, amountKeys, blankFor, defaultSetup, legacySetup, presets} from "./presets.mjs";

export const limits = {months:[1,24], investPct:[0,100], managedPct:[0,100]};

export function cents(value) {
  const s = String(value).trim();
  if (!/^\d{1,9}(?:\.\d{0,2})?$/.test(s)) throw new Error("Use a positive amount or zero, with up to two decimals and nine whole digits.");
  const [whole, fraction=""] = s.split(".");
  return Number(whole)*100 + Number(fraction.padEnd(2,"0"));
}

export function plan(fields, setup=defaultSetup) {
  const accounts = accountsFor(setup);
  const preset = presets[setup.preset];
  const optional = accounts.slice(3);
  const amounts = amountKeys(accounts);
  const v = {};
  for (const key of amounts) v[key] = cents(fields[key]);
  for (const [key,[low,high]] of Object.entries(limits)) {
    const value = Number(fields[key]);
    if (!/^\d+$/.test(String(fields[key])) || !Number.isInteger(value) || value<low || value>high)
      throw new Error("Check the months and percentages in your plan.");
    v[key] = value;
  }
  const emergency = v.expenses * v.months;
  const offset = Math.min(v.outside, emergency);
  const reserve = emergency - offset + v.upcoming + v.debt;
  const available = v.cash + v.newMoney;
  const gap = Math.max(0, reserve - available);
  const surplus = Math.max(0, available - reserve);
  const warnings = [];
  const budget = v.expenses ? Math.round(surplus * v.investPct / 100) : 0;
  const earmarked = optional.reduce((sum, a) => sum+v["add_"+a.id],0);
  const errors = [];
  if (!v.expenses) errors.push("Enter monthly essentials to calculate a reserve before allocating money.");
  if (earmarked > budget) errors.push("Optional deposits exceed your investment budget. Reduce them or review the share of surplus to invest.");
  if ("iraRoom" in v && v.add_roth + v.add_traditional > v.iraRoom)
    errors.push("Roth and traditional IRA deposits exceed the combined room you entered. Check your eligibility and remaining room.");
  const spending = errors.length ? 0 : budget;
  const flexible = Math.max(0, spending - earmarked);
  const managed = Math.round(flexible * v.managedPct / 100);
  const deposits = {cash:v.newMoney-spending, managed, bonds:flexible-managed};
  for (const a of optional) deposits[a.id] = errors.length ? 0 : v["add_"+a.id];
  const rows = accounts.map(a=>({...a, before:v[a.id], change:deposits[a.id], after:v[a.id]+deposits[a.id]}));
  const total = rows.reduce((sum, r)=>sum+r.after,0);
  for (const r of rows) {
    if (r.change<=0) continue;
    const min = (r.before ? preset.additional : preset.opening)?.[r.id];
    if (min && r.change < min*100)
      warnings.push(r.label+" may need at least $"+min.toLocaleString("en-US")+
        (r.before ? " for an additional deposit." : " to open. Consider keeping this amount in cash until then."));
    if (["roth","traditional","sep"].includes(r.id))
      warnings.push("Verify "+r.label+" eligibility, tax year and contribution limits before funding.");
    if (r.id==="custodial") warnings.push("Custodial funds belong to the child. The account total includes them for tracking only.");
  }
  return {currency:setup.currency||"USD", emergency, offset, reserve, available, gap, surplus, budget, earmarked, flexible,
    spending, total, rows, deposits, warnings, errors, v};
}

// Target stock exposure across the two flexible portfolios, without selling.
export function suggestSplit(p, managedStocks, targetStocks) {
  if (!Array.isArray(p?.errors) || p.errors.length || !p.v ||
      ![managedStocks, targetStocks].every(n=>Number.isInteger(n) && n>=0 && n<=100) ||
      managedStocks===0) return null;
  const {managed, bonds} = p.v;
  const {flexible} = p;
  if (![managed, bonds, flexible].every(n=>Number.isSafeInteger(n) && n>=0) || !flexible) return null;
  const total = managed + bonds + flexible;
  if (!Number.isSafeInteger(total*100)) return null;

  // Use plan's exact deposit rounding. Start at the ideal percentage to break
  // ties when multiple slider positions deposit the same number of cents.
  const needed = targetStocks*total - managedStocks*managed;
  const ideal = Math.round(needed / (managedStocks*flexible) * 100);
  let managedPct = Math.min(100, Math.max(0, ideal));
  const stockWeight = pct => (managed + Math.round(flexible*pct/100)) * managedStocks;
  const error = pct => Math.abs(stockWeight(pct) - targetStocks*total);
  for (let pct=0; pct<=100; pct++) {
    if (error(pct)<error(managedPct)) managedPct = pct;
  }
  return {managedPct, achievedPct:stockWeight(managedPct)/total,
    minPct:stockWeight(0)/total, maxPct:stockWeight(100)/total};
}

// This is a hypothetical split of only the two flexible deposits, not existing holdings.
export function exposure(p, equity, domestic) {
  if (![equity,domestic].every(n=>Number.isInteger(n) && n>=0 && n<=100))
    throw new Error("Use percentages from 0 to 100.");
  const stocks = Math.round(p.deposits.managed*equity/100);
  const us = Math.round(stocks*domestic/100);
  return {VTI:us, VXUS:stocks-us, BND:p.flexible-stocks};
}

export function installments(amount, count) {
  if (!Number.isSafeInteger(amount) || amount<0 || ![1,3,6,12].includes(count))
    throw new Error("Invalid deposit schedule.");
  return Array.from({length:count},(_,i)=>Math.floor(amount/count)+(i<amount%count ? 1 : 0));
}

// Buy and hold on shared price dates. No forward filling or reconstructed returns.
export function replay(allocation, data, period) {
  const holdings = Object.entries(allocation).filter(([,amount])=>amount>0);
  if (!holdings.length) return null;
  const parts = [];
  let start, end, principal=0;
  for (const [symbol, amount] of holdings) {
    const item = data[symbol], p = item?.periods?.[period];
    if (!p || item.stale || (start && (start!==p.start || end!==p.end))) return null;
    if (!Array.isArray(p.series) || p.series[0]?.date!==p.start || p.series.at(-1)?.date!==p.end ||
        p.series[0]?.value!==100 || p.series.some((point,i)=>!point?.date || (i>0 && point.date<=p.series[i-1].date))) return null;
    start=p.start; end=p.end;
    principal+=amount;
    parts.push({amount, series:p.series});
  }
  let peak=principal, worst=0, value=principal;
  const dates = parts[0].series;
  if (dates.length<2 || parts.some(part=>part.series.length!==dates.length)) return null;
  for (let i=0;i<dates.length;i++) {
    value=0;
    for (const part of parts) {
      const point=part.series[i];
      if (point.date!==dates[i].date || !Number.isFinite(point.value) || point.value<=0) return null;
      value+=part.amount*point.value/100;
    }
    peak=Math.max(peak,value);
    worst=Math.min(worst,value/peak-1);
  }
  return {principal, change:Math.round(value-principal), drawdown:worst, start, end};
}


// The original format predated account presets and always meant Wealthfront.
export function readPlanFile(text) {
  const data=JSON.parse(text);
  const setup=data?.version===1 ? legacySetup : data?.setup;
  const fields=data?.fields;
  if (![1,2].includes(data?.version) || typeof data.example!=="boolean" ||
      !setup || !fields || Array.isArray(fields) || typeof fields!=="object")
    throw new Error("Invalid plan file.");
  const supportedKeys=data.version===1 ? ["version","example","fields"] : ["version","example","fields","setup"];
  if (Object.keys(data).some(key=>!supportedKeys.includes(key)) ||
      Object.keys(setup).some(key=>!["preset","labels","extra","currency"].includes(key)))
    throw new Error("Unexpected plan settings.");
  const keys=Object.keys(blankFor(setup));
  if (Object.keys(fields).length!==keys.length ||
      keys.some(k=>!Object.hasOwn(fields,k) || typeof fields[k]!=="string" || fields[k].length>16))
    throw new Error("The saved fields do not match the account setup.");
  plan(fields,setup);
  return {example:data.example,fields,setup:{
    preset:setup.preset, labels:{...setup.labels}, extra:[...setup.extra],
    ...(setup.currency ? {currency:setup.currency} : {})
  }};
}

export function writePlanFile(fields, setup, example) {
  const text=JSON.stringify({version:2, example, setup, fields},null,2);
  readPlanFile(text);
  return text;
}
