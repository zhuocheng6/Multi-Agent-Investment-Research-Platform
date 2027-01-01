// All money in the model is integer US cents. Only the form uses dollar strings.
export const accounts = [
  {id:"cash", label:"Cash Account", color:"#106958", note:"Liquid reserve and any money left unassigned. The APY can change."},
  {id:"managed", label:"Wealthfront Portfolio", color:"#66b9a4", note:"Taxable automated investing. Its own stock and bond mix depends on your settings."},
  {id:"bonds", label:"Bond Portfolio", color:"#e2ac54", note:"A portfolio of bond ETFs. Prices can fall, unlike a fixed amount of spending cash."},
  {id:"ladder", label:"Bond Ladder", color:"#8d83ce", note:"Staggered US Treasuries. Match maturities to your goals. Selling early can mean a loss."},
  {id:"brokerage", label:"Brokerage / Stock Investing", color:"#5281b6", note:"Self-directed holdings. Check for overlap with your managed portfolio."},
  {id:"sp", label:"S&P 500 Direct", color:"#c07657", note:"Large US companies. Check overlap with other US stock funds."},
  {id:"nasdaq", label:"Nasdaq-100 Direct", color:"#bc8ab1", note:"A narrower stock index. Check concentration and overlap."},
  {id:"roth", label:"Roth IRA", color:"#91ad53", note:"Income rules apply. Count contributions across providers."},
  {id:"traditional", label:"Traditional IRA", color:"#697ea1", note:"Shares the regular IRA limit with Roth. Deductibility varies."},
  {id:"sep", label:"SEP IRA", color:"#47949d", note:"Only enter eligible employer contributions under your SEP plan."},
  {id:"college", label:"529 College Savings", color:"#cf8282", note:"Education savings. Review your state’s plan and qualified expenses."},
  {id:"custodial", label:"Custodial account", color:"#91826c", note:"Assets belong to the child. Include only funds meant for them."},
];
export const optional = accounts.slice(3);
export const amounts = ["cash","newMoney","expenses","outside","upcoming","debt","iraRoom",
  ...accounts.slice(1).map(a=>a.id), ...optional.map(a=>"add_"+a.id)];
export const limits = {months:[1,24], investPct:[0,100], managedPct:[0,100]};
export const blank = Object.fromEntries([
  ...amounts.map(id=>[id,"0"]), ["months","6"], ["investPct","0"], ["managedPct","100"]
]);
export const example = {...blank, cash:"32000",newMoney:"18000",expenses:"3000",upcoming:"7000",
  investPct:"100",managedPct:"75",managed:"10000",bonds:"2000",roth:"8000",add_roth:"5000",iraRoom:"5000"};

export function cents(value) {
  const s = String(value).trim();
  if (!/^\d{1,9}(?:\.\d{0,2})?$/.test(s)) throw new Error("Use a positive dollar amount or zero, with up to two decimals and nine whole digits.");
  const [whole, fraction=""] = s.split(".");
  return Number(whole)*100 + Number(fraction.padEnd(2,"0"));
}

export function plan(fields) {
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
  if (v.add_roth + v.add_traditional > v.iraRoom)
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
    const opening = {sp:5000,nasdaq:5000,managed:500,bonds:500,ladder:500,college:500};
    const extra = {managed:100,bonds:100,ladder:100};
    const min = (r.before ? extra : opening)[r.id];
    if (min && r.change < min*100)
      warnings.push(r.label+" may need at least $"+min.toLocaleString("en-US")+
        (r.before ? " for an additional deposit." : " to open. Consider keeping this amount in cash until then."));
    if (["roth","traditional","sep"].includes(r.id))
      warnings.push("Verify "+r.label+" eligibility, tax year and contribution limits before funding.");
    if (r.id==="custodial") warnings.push("Custodial funds belong to the child. The account total includes them for tracking only.");
  }
  return {emergency, offset, reserve, available, gap, surplus, budget, earmarked, flexible,
    spending, total, rows, deposits, warnings, errors, v};
}

// Target stock exposure across just the two taxable portfolios, without selling.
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


// Load only form values. Reject nested objects or additional fields in saved files.
export function readPlanFile(text) {
  const data=JSON.parse(text);
  const fields=data?.fields;
  const keys=Object.keys(blank);
  if (data?.version!==1 || typeof data.example!=="boolean" || !fields ||
      Object.keys(fields).length!==keys.length || keys.some(k=>typeof fields[k]!=="string")) {
    throw new Error("Invalid plan file.");
  }
  plan(fields);
  return {example:data.example, fields};
}
