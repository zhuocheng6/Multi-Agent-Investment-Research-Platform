// Pure simulation functions use fractional rates, major currency units and ISO dates.
const DAY = 86400000;
const years = (a, b) => (Date.parse(b) - Date.parse(a)) / (365.2425 * DAY);
const iso = d => new Date(d).toISOString().slice(0, 10);
const validDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && Number.isFinite(Date.parse(s)) && iso(s) === s;

function check(ok, message) {
  if (!ok) throw new Error(message);
}

function range(x, lo, hi, name, integer = false) {
  check(Number.isFinite(x) && x >= lo && x <= hi && (!integer || Number.isInteger(x)),
    "Check " + name + " and its allowed range.");
}

// Repeatable 32-bit generator. Box-Muller produces independent standard normal draws.
function normal(seed) {
  let s = seed;
  function uniform() {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  }
  return () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

/** A deterministic teaching fixture. No prices or symbols from the provider. */
export function exampleHistory() {
  const rand = normal(71243), rows = [{date: "2015-12-31", a: 100, b: 100, m: 100}];
  let a = 100, b = 100, m = 100;
  for (let t = Date.UTC(2016, 0, 1); t < Date.UTC(2026, 0, 1); t += DAY) {
    const day = new Date(t).getUTCDay();
    if (!day || day === 6) continue;
    const shock = rand();
    a *= Math.exp(0.00024 + 0.009 * shock + 0.004 * rand());
    b *= Math.exp(0.00009 - 0.0004 * shock + 0.003 * rand());
    m *= Math.exp(0.00021 + 0.008 * shock + 0.002 * rand());
    rows.push({date: iso(t), a, b, m});
  }
  return {rows, currency: "USD", names: ["Asset A", "Asset B", "Index"], example: true};
}

/** Use only common closes in a single currency. FX conversions happen on the server. */
export function alignHistory(reports, target = "") {
  check(reports.length === 3, "Choose two assets and a benchmark.");
  const currency = reports[0].currency;
  check(/^[A-Z]{3}$/.test(currency) && (!target || currency === target)
    && reports.every(r => r.currency === currency),
    "Choose symbols in the same quote currency or set a common base currency.");
  const prices = reports.map(r => {
    check(r.stale === false, "Fresh history is unavailable for " + r.symbol + ".");
    const series = ["10Y", "5Y", "3Y", "1Y", "3M", "1M"]
      .map(k => r.periods?.[k]?.series).find(s => Array.isArray(s) && s.length);
    check(series, "No complete history for " + r.symbol + ".");
    let last = "";
    const map = new Map();
    for (const p of series) {
      check(validDate(p.date) && p.date > last && Number.isFinite(p.value) && p.value > 0,
        "Invalid price or trading date for " + r.symbol + ".");
      map.set(p.date, p.value);
      last = p.date;
    }
    check(last === r.as_of, "Price dates disagree for " + r.symbol + ".");
    return map;
  });
  const rows = [];
  for (const [date, a] of prices[0]) {
    const b = prices[1].get(date), m = prices[2].get(date);
    if (b && m) rows.push({date, a, b, m});
  }
  check(rows.length >= 3 && reports.every(r => Date.parse(r.as_of) - Date.parse(rows.at(-1).date) <= 7 * DAY),
    "These symbols have too little recent overlap.");
  const converted = reports.filter(r => r.native_currency && r.native_currency !== currency);
  const fx = [...new Set(converted.flatMap(r => Object.entries(r.fx_dates || {})
    .filter(([, date]) => validDate(date)).map(([symbol, date]) => symbol + " " + date)))];
  return {rows, currency, names: reports.map(r => r.symbol), example: false, fx};
}

function windowFor(rows, opts) {
  const {start = rows[0]?.date, end = rows.at(-1)?.date} = opts;
  check(validDate(start) && validDate(end) && start < end, "Choose a start date before the end date.");
  check(start >= rows[0]?.date && end <= rows.at(-1)?.date, "Choose dates within the available history.");
  const first = rows.findIndex(row => row.date >= start);
  const last = rows.findLastIndex(row => row.date <= end);
  check(last > first, "Choose at least two matching sessions.");
  const data = rows.slice(first, last + 1);
  const span = (Date.parse(data.at(-1).date) - Date.parse(data[0].date)) / DAY;
  const withWarmup = rows.slice(Math.max(0, first - (opts.lookback ?? 0)), last + 1);
  check(data.length >= span * 0.55 && withWarmup.every((row, i) => !i ||
    Date.parse(row.date) - Date.parse(withWarmup[i - 1].date) <= 12 * DAY),
    "Too many missing common dates. Try a shorter window or different symbols.");
  range(opts.initial, 0.01, 1e10, "starting amount");
  range(opts.fee, 0, 0.1, "annual fee");
  range(opts.cost, 0, 0.1, "trading cost");
  return {data, first};
}

// Solve the self-financing rebalance. Fees apply separately to each buy and sale.
function trade(held, total, weights, cost) {
  const turnover = net => held.reduce((v, amount, i) => v + Math.abs(amount - weights[i] * net), 0);
  if (turnover(total) <= total * 1e-12) return null;
  let net = total;
  if (cost) {
    let lo = 0, hi = total;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (mid + turnover(mid) * cost > total) hi = mid;
      else lo = mid;
    }
    net = lo;
  }
  const next = weights.map(w => w * net);
  const trades = next.filter((v, i) => Math.abs(v - held[i]) > total * 1e-12).length;
  return {next, cash: net * (1 - weights[0] - weights[1]), trades, paid: total - net};
}

// Revalue yesterday's holdings first. Only touches positions at today's close.
function replay(data, opts, label, rule, key = "a") {
  let held = [0, 0], cash = opts.initial, peak = cash, drawdown = 0, fees = 0, orders = 0;
  const series = data.map((row, i) => {
    const prior = data[i - 1];
    if (prior) {
      const retained = (1 - opts.fee) ** years(prior.date, row.date);
      held = [key, "b"].map((k, j) => {
        const gross = held[j] * (row[k] / prior[k]);
        fees += gross * (1 - retained);
        return gross * retained;
      });
    }
    const action = rule(i, row, prior);
    if (typeof action === "number") {
      // A scheduled order spends a fixed budget inclusive of its fee.
      const purchase = action / (1 + opts.cost);
      held[0] += purchase;
      cash -= action;
      fees += action - purchase;
      orders++;
    } else if (action) {
      const order = trade(held, held[0] + held[1] + cash, action, opts.cost);
      if (order) {
        held = order.next;
        cash = order.cash;
        fees += order.paid;
        orders += order.trades;
      }
    }
    const value = held[0] + held[1] + cash;
    check(Number.isFinite(value) && value > 0, "History produced an invalid balance.");
    peak = Math.max(peak, value);
    drawdown = Math.min(drawdown, value / peak - 1);
    return {date: row.date, value};
  });
  const ending = series.at(-1).value;
  return {label, ending, change: ending / opts.initial - 1, drawdown, fees, orders, series};
}

const defaults = {initial: 10000, cost: 0.0005, fee: 0};
const hold = i => i === 0 ? [1, 0] : null;

export function backtest(history, options = {}) {
  const opts = {...defaults, weight: 0.6, rebalance: 3, lookback: 100, ...options};
  const {lookback, weight, rebalance} = opts;
  range(weight, 0, 1, "mix");
  range(lookback, 2, 250, "moving average", true);
  check([0, 1, 3, 12].includes(rebalance), "Choose a rebalancing schedule.");
  const {rows, names} = history;
  const {data, first} = windowFor(rows, opts);
  const bucket = row => row.date.slice(0, 4) * 12 + Number(row.date.slice(5, 7)) - 1;
  const mix = (i, now, prev) => !i || (rebalance && Math.floor(bucket(now) / rebalance)
    !== Math.floor(bucket(prev) / rebalance)) ? [weight, 1 - weight] : null;
  check(first + data.length > lookback + 1, "Load more history or shorten the moving average.");
  let sum = rows.slice(Math.max(0, first - lookback), first).reduce((s, row) => s + row.a, 0);
  const signal = i => {
    const j = first + i;
    // At close j only prices through j-1 are available for the signal.
    // Ignore floating-point drift on flat series.
    const invest = j >= lookback && rows[j - 1].a > sum / lookback * (1 + 1e-12);
    sum += rows[j].a - (rows[j - lookback]?.a ?? 0);
    return invest ? [1, 0] : [0, 0];
  };
  return {
    warmup: Math.max(0, lookback - first),
    lines: [
      replay(data, opts, "Hold " + names[0], hold),
      replay(data, opts, lookback + "-day trend", signal),
      replay(data, opts, "Two-asset mix", mix),
      replay(data, opts, "Benchmark " + names[2], hold, "m")
    ]
  };
}

function monthly(date, count) {
  const d = new Date(date);
  const month = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + count, 1);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + count + 1, 1);
  return iso(Math.min(next - DAY, month + (d.getUTCDate() - 1) * DAY));
}

export function compareTiming(history, options = {}) {
  const opts = {...defaults, count: 12, frequency: "month", ...options};
  const {count, frequency, initial} = opts;
  range(count, 2, 120, "installments", true);
  check(["month", "week"].includes(frequency), "Choose a weekly or monthly schedule.");
  const {data} = windowFor(history.rows, {...opts, lookback: 0});
  const amount = Math.round(initial * 100);
  check(Math.abs(amount / 100 - initial) < 1e-6 && amount >= count,
    "Use at most two decimal places and at least 0.01 per installment.");
  const schedule = new Map();
  const first = data[0].date;
  for (let i = 0; i < count; i++) {
    const due = frequency === "month" ? monthly(first, i) : iso(Date.parse(first) + i * 7 * DAY);
    const day = data.find(row => row.date >= due);
    check(day, "Choose a longer window or fewer installments to invest the entire budget.");
    const cents = Math.floor(amount / count) + Number(i < amount % count);
    schedule.set(day.date, (schedule.get(day.date) ?? 0) + cents);
  }
  return {
    schedule: [...schedule].map(([date, cents]) => ({date, cents})),
    lines: [
      replay(data, opts, "Lump sum", i => i === 0 ? initial : null),
      replay(data, opts, "Installments", (_, row) => schedule.has(row.date) ? schedule.get(row.date) / 100 : null)
    ]
  };
}

/** Annual lognormal draws, real end-of-year saving and beginning-of-year spending. */
export function retirement(options = {}) {
  const o = {initial: 100000, saving: 12000, spend: 30000, saveYears: 20, retireYears: 30,
    mean: 0.065, volatility: 0.15, inflation: 0.025, fee: 0.002, seed: 42, paths: 2000, ...options};
  for (const key of ["initial", "saving", "spend"]) range(o[key], 0, 1e10, key);
  range(o.saveYears, 0, 60, "years saving", true);
  range(o.retireYears, 1, 60, "years in retirement", true);
  range(o.mean, -0.5, 0.5, "expected return");
  range(o.volatility, 0, 1, "volatility");
  range(o.inflation, -0.1, 0.3, "inflation");
  range(o.fee, 0, 0.1, "annual fee");
  range(o.seed, 0, 4294967295, "seed", true);
  range(o.paths, 1, 5000, "paths", true);
  const rand = normal(o.seed);
  const logVar = Math.log1p((o.volatility / (1 + o.mean)) ** 2);
  const scale = Math.sqrt(logVar), location = Math.log1p(o.mean) - logVar / 2;
  const balances = new Float64Array(o.paths).fill(o.initial);
  const failed = new Uint8Array(o.paths);
  const series = [];
  for (let year = 0; year <= o.saveYears + o.retireYears; year++) {
    const retired = year > o.saveYears;
    if (year) {
      for (let j = 0; j < o.paths; j++) {
        if (retired) {
          if (balances[j] < o.spend) failed[j] = 1;
          balances[j] = Math.max(0, balances[j] - o.spend);
        }
        const gross = Math.exp(location + scale * rand());
        balances[j] *= gross * (1 - o.fee) / (1 + o.inflation);
        if (!retired) balances[j] += o.saving;
      }
    }
    const sorted = balances.slice().sort();
    const percentile = p => {
      const i = p * (o.paths - 1), f = i - Math.floor(i);
      return sorted[Math.floor(i)] * (1 - f) + sorted[Math.ceil(i)] * f;
    };
    series.push({year, low: percentile(0.1), median: percentile(0.5), high: percentile(0.9),
      depletion: sorted.filter(v => v === 0).length / o.paths});
  }
  return {series, depletion: series.at(-1).depletion,
    shortfall: failed.reduce((sum, v) => sum + v, 0) / o.paths, paths: o.paths, start: o.saveYears};
}

const percent = x => (Math.abs(x) < 0.00005 ? "0" : (x * 100).toFixed(2).replace(/\.?0+$/, "")) + "%";
const money = currency => new Intl.NumberFormat("en-US",
  {style: "currency", currency, minimumFractionDigits: 0, maximumFractionDigits: 2}).format;
const colors = ["#136551", "#b46a24", "#7855b8", "#4282b8"];
function node(parent, tag, text = "", cls = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  parent.append(el);
  return el;
}

function table(parent, headers, rows) {
  const wrap = node(parent, "div", "", "scroll");
  wrap.tabIndex = 0;
  const table = node(wrap, "table");
  const head = table.createTHead().insertRow();
  headers.forEach(label => { node(head, "th", label).scope = "col"; });
  const body = table.createTBody();
  for (const fields of rows) {
    const row = body.insertRow();
    for (const value of fields) row.insertCell().textContent = value;
  }
}

// Plot session index for history, year number for the retirement distribution.
function chart(parent, labels, curves, currency, split = null) {
  const fmt = money(currency);
  const compact = new Intl.NumberFormat("en-US", {notation: "compact", maximumSignificantDigits: 3});
  const vals = curves.flatMap(line => line.values);
  const high = Math.max(1, ...vals), low = Math.min(...vals);
  const pad = Math.max(high * 0.02, (high - low) * 0.09);
  const floor = Math.max(0, low - pad), span = high + pad - floor;
  const y = v => 220 * (1 - (v - floor) / span);
  const end = labels.length - 1;
  const box = node(parent, "div", "", "sim-plot");
  const plot = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  plot.setAttribute("viewBox", "0 0 1000 220");
  plot.setAttribute("preserveAspectRatio", "none");
  plot.setAttribute("aria-hidden", "true");
  box.append(plot);
  function shape(tag, attrs) {
    const el = document.createElementNS(plot.namespaceURI, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    plot.append(el);
  }
  for (let i = 0; i <= 4; i++) {
    const level = floor + span * i / 4;
    const tick = node(box, "small", compact.format(level), "sim-tick");
    tick.style.bottom = i * 25 + "%";
    shape("line", {x1: 0, x2: 1000, y1: y(level), y2: y(level), stroke: "#dfe9e4"});
  }
  const points = curves.map(c => c.values.map((v, i) => (1000 * i / end).toFixed(2) + "," + y(v).toFixed(2)));
  if (split !== null) {
    shape("polygon", {fill: "#e1f0e5", opacity: 0.8, points: [...points[1], ...points[2].slice().reverse()].join(" ")});
    if (split > 0) shape("line", {x1: 1000 * split / end, x2: 1000 * split / end,
      y1: 0, y2: 220, stroke: "#70847c", "stroke-dasharray": "6 4"});
  }
  points.forEach((line, i) => shape("polyline", {points: line.join(" "), fill: "none",
    stroke: colors[i], "stroke-width": i ? 1.75 : 2.4, "vector-effect": "non-scaling-stroke"}));
  const cross = node(box, "div", "", "sim-cross");
  const axis = node(parent, "div", "", "row sim-axis");
  const stamp = node(axis, "b");
  node(axis, "small", "Hover or use arrow keys");
  const legend = node(parent, "div", "", "sim-legend");
  const outputs = curves.map((line, i) => {
    const group = node(legend, "div");
    const key = node(group, "small");
    node(key, "i", "", "dot").style.background = colors[i];
    key.append(line.label);
    return node(group, "b");
  });
  box.tabIndex = 0;
  box.setAttribute("role", "slider");
  box.setAttribute("aria-label", "Portfolio balances in " + currency);
  box.setAttribute("aria-valuemin", "0");
  box.setAttribute("aria-valuemax", end);
  let index;
  function show(i) {
    index = Math.max(0, Math.min(i, end));
    cross.style.left = 100 * index / end + "%";
    stamp.textContent = labels[index];
    const values = curves.map((line, j) => {
      outputs[j].textContent = fmt(line.values[index]);
      return line.label + " " + outputs[j].textContent;
    });
    box.setAttribute("aria-valuenow", index);
    box.setAttribute("aria-valuetext", [labels[index], ...values].join(", "));
  }
  box.onpointermove = box.onpointerdown = e => {
    const bounds = box.getBoundingClientRect();
    show(Math.round((e.clientX - bounds.left) * end / bounds.width));
  };
  box.onpointerleave = e => { if (e.pointerType !== "touch" && document.activeElement !== box) show(end); };
  box.onkeydown = e => {
    const keys = {ArrowRight: index + 1, ArrowLeft: index - 1, ArrowUp: index + 1,
      ArrowDown: index - 1, Home: 0, End: end};
    if (Object.hasOwn(keys, e.key)) { e.preventDefault(); show(keys[e.key]); }
  };
  show(end);
}

function historyView(parent, history, options, timing) {
  const result = timing ? compareTiming(history, options) : backtest(history, options);
  const {currency, names, example} = history;
  const fmt = money(currency);
  const dates = result.lines[0].series.map(p => p.date);
  const title = node(parent, "div", "", "row");
  node(title, "h2", "Growth of " + fmt(options.initial));
  node(title, "span", example ? "Synthetic example" : currency + " · adjusted closes", example ? "badge" : "small");
  node(parent, "p", dates[0] + " – " + dates.at(-1) + " · " + dates.length + " common sessions · " + currency, "small");
  chart(parent, dates, result.lines.map(l => ({label: l.label, values: l.series.map(p => p.value)})), currency);
  table(parent, ["Strategy", "Ending", "Return", "Drawdown", "Fees", "Orders"], result.lines.map(l =>
    [l.label, fmt(l.ending), percent(l.change), percent(l.drawdown), fmt(l.fees), l.orders]));
  if (timing) {
    const gap = result.lines[1].ending - result.lines[0].ending;
    const diff = Math.abs(gap) < 0.005 ? "Both schedules finished at the same value."
      : "Installments finished " + fmt(Math.abs(gap)) + (gap > 0 ? " ahead of" : " below") + " the lump sum.";
    node(parent, "p", "Both start with " + fmt(options.initial) + " for " + names[0] + ". " + diff, "result");
    const details = node(parent, "details");
    node(details, "summary", "Installment schedule");
    table(details, ["Execution date", "Budget including fees"], result.schedule.map(p => [p.date, fmt(p.cents / 100)]));
  } else {
    const description = "Trend holds " + names[0] + " when the prior close is above its trailing " +
      options.lookback + "-session average. It trades on the next close and holds cash otherwise. ";
    const warmup = result.warmup ? "It spends the first " + result.warmup + " sessions in cash to build history. " : "";
    node(parent, "p", description + warmup + "The mix starts with " + percent(options.weight) +
      " in " + names[0] + " and the rest in " + names[1] + ".", "result");
  }
  node(parent, "p", "Waiting cash earns zero. Annual fees apply to invested balances. Trading costs apply to buys and sales. No taxes or final sale. Historical results cannot predict future returns.", "small");
}

function retirementView(parent, options) {
  const {series, paths, start, depletion, shortfall} = retirement(options);
  const fmt = money("USD");
  node(parent, "h2", "Retirement outcomes");
  node(parent, "p", paths.toLocaleString("en-US") + " Monte Carlo paths · year-end balances in today’s USD", "small");
  const summary = node(parent, "div", "", "sim-summary");
  for (const [title, value] of [["Ended at zero", percent(depletion)], ["Missed spending", percent(shortfall)],
    ["Median ending balance", fmt(series.at(-1).median)]]) {
    const block = node(summary, "div");
    node(block, "small", title);
    node(block, "strong", value);
  }
  chart(parent, series.map(p => "Year " + p.year), [
    {label: "Median", values: series.map(p => p.median)},
    {label: "10th percentile", values: series.map(p => p.low)},
    {label: "90th percentile", values: series.map(p => p.high)}
  ], "USD", start);
  node(parent, "p", "The shaded band contains the middle 80% of modeled balances at each year. " +
    (start ? "The dashed line marks the start of retirement." : "Withdrawals start immediately."), "small");
  const milestones = [...new Set([start, start + Math.ceil((series.length - 1 - start) / 2), series.length - 1])];
  table(parent, ["Year", "10th", "Median", "90th", "At zero"], milestones.map(i => {
    const q = series[i];
    return [i === start ? i + " · retire" : i, fmt(q.low), fmt(q.median), fmt(q.high), percent(q.depletion)];
  }));
  node(parent, "p", "Missed spending counts paths unable to fund at least one full withdrawal. A final withdrawal can leave exactly zero while covering all spending.", "result");
  node(parent, "p", "Each year draws an independent lognormal growth factor. Saving occurs at year-end and retirement spending at year-start. Both keep pace with inflation. The model excludes taxes, pensions and changes in market conditions. These frequencies depend on your inputs.", "small");
}

export function mountSimulate(root) {
  // Only fixed application strings enter this template. Input and provider data use textContent.
  root.innerHTML = `
    <div class="intro">
      <div><h1>Simulations</h1><p>Test investment rules, compare deposit schedules or explore retirement outcomes.</p></div>
      <div class="toggle" role="group" aria-label="Simulation type">
        <button type="button" data-mode="history">Backtest</button>
        <button type="button" data-mode="timing">Deposit timing</button>
        <button type="button" data-mode="retire">Retirement</button>
      </div>
    </div>
    <form class="panel sim-source">
      <div class="sim-symbols">
        <label>First asset<input name="asset" value="VTI" maxlength="15" required autocomplete="off"></label>
        <label>Second asset<input name="second" value="BND" maxlength="15" required autocomplete="off"></label>
        <label>Benchmark<input name="market" value="SPY" maxlength="15" required autocomplete="off"></label>
        <label>Base currency<select name="base">
          <option value="">Native</option><option>USD</option><option>EUR</option><option>GBP</option>
          <option>CAD</option><option>AUD</option><option>JPY</option><option>HKD</option><option>INR</option>
        </select></label>
        <button type="submit" class="primary">Load history</button>
        <button type="button" class="border">Use example</button>
      </div>
      <p class="small" role="status"></p>
    </form>
    <div class="layout">
      <form class="panel controls sim-settings" autocomplete="off">
        <fieldset class="sim-history">
          <h2>Test settings</h2>
          <div class="toggle" role="group" aria-label="History window">
            <button type="button" data-years="1">1Y</button><button type="button" data-years="3">3Y</button>
            <button type="button" data-years="5">5Y</button><button type="button" data-years="10">10Y</button>
            <button type="button" data-years="0">All</button>
          </div>
          <label>Start date<input type="date" name="start" required></label>
          <label>End date<input type="date" name="end" required></label>
          <label><span class="sim-unit">Budget</span><input type="number" name="initial" min="0.01" max="10000000000" step="0.01" value="10000" required></label>
          <label>Annual fee (%)<input type="number" name="fee" min="0" max="10" step="any" value="0" required></label>
          <label>Trading cost (bps)<input type="number" name="cost" min="0" max="1000" step="any" value="5" required></label>
          <small>1 basis point is 0.01% of the value traded.</small>
          <fieldset class="sim-rules">
            <label>Trend window (days)<input type="number" name="lookback" min="2" max="250" value="100" required></label>
            <label>First asset in mix (%)<input type="number" name="weight" min="0" max="100" step="any" value="60" required></label>
            <label>Rebalance<select name="rebalance"><option value="1">Monthly</option><option value="3" selected>Quarterly</option><option value="12">Yearly</option><option value="0">Never</option></select></label>
          </fieldset>
          <fieldset class="sim-timing">
            <label>Installments<input type="number" name="count" min="2" max="120" value="12" required></label>
            <label>Frequency<select name="frequency"><option value="month">Monthly</option><option value="week">Weekly</option></select></label>
            <p class="small">Both schedules use the full budget, available on day one. Orders run on the first eligible session on or after each due date.</p>
          </fieldset>
        </fieldset>
        <fieldset class="sim-retire">
          <h2>Retirement inputs</h2>
          <p class="small">Use today’s USD. Defaults illustrate one scenario.</p>
          <label>Starting balance<input type="number" name="capital" min="0" max="10000000000" step="0.01" value="100000" required></label>
          <label>Annual saving<input type="number" name="saving" min="0" max="10000000000" step="0.01" value="12000" required></label>
          <label>Years until retirement<input type="number" name="saveYears" min="0" max="60" value="20" required></label>
          <label>Annual withdrawal<input type="number" name="spend" min="0" max="10000000000" step="0.01" value="30000" required></label>
          <label>Years retired<input type="number" name="retireYears" min="1" max="60" value="30" required></label>
          <label>Nominal return (%)<input type="number" name="mean" min="-50" max="50" step="any" value="6.5" required></label>
          <label>Volatility (%)<input type="number" name="volatility" min="0" max="100" step="any" value="15" required></label>
          <label>Inflation (%)<input type="number" name="inflation" min="-10" max="30" step="any" value="2.5" required></label>
          <label>Annual fee (%)<input type="number" name="expense" min="0" max="10" step="any" value="0.2" required></label>
          <label>Random seed<input type="number" name="seed" min="0" max="4294967295" value="42" required></label>
          <small>Keep the same seed to compare assumptions with the same return shocks.</small>
        </fieldset>
      </form>
      <div class="panel sim-output"></div>
    </div>`;
  const $ = selector => root.querySelector(selector);
  const source = $(".sim-source"), settings = $(".sim-settings"), output = $(".sim-output");
  const status = $(".sim-source [role=status]");
  const buttons = [...root.querySelectorAll("[data-years]")];
  const field = name => settings.elements.namedItem(name);
  const value = name => Number(field(name).value);
  let history = exampleHistory(), mode = "history", loading = false, dirty = false, failure = "", timer;
  const render = () => {
    clearTimeout(timer);
    output.replaceChildren();
    if (mode !== "retire" && (loading || dirty || failure)) {
      node(output, "p", failure || (loading ? "Checking common price history…" : "Load the new symbols or choose the synthetic example."), failure ? "warn" : "small");
      return;
    }
    const invalid = settings.querySelector(":invalid:not(fieldset)");
    if (invalid) {
      node(output, "p", invalid.labels[0].textContent + " · " + invalid.validationMessage, "warn");
      return;
    }
    try {
      if (mode === "retire") {
        retirementView(output, {initial: value("capital"), saving: value("saving"), spend: value("spend"),
          saveYears: value("saveYears"), retireYears: value("retireYears"), mean: value("mean") / 100,
          inflation: value("inflation") / 100, volatility: value("volatility") / 100,
          fee: value("expense") / 100, seed: value("seed")});
      } else {
        historyView(output, history, {start: field("start").value, end: field("end").value, initial: value("initial"),
          cost: value("cost") / 10000, fee: value("fee") / 100, weight: value("weight") / 100,
          lookback: value("lookback"), rebalance: value("rebalance"), count: value("count"),
          frequency: field("frequency").value}, mode === "timing");
      }
    } catch (error) {
      output.replaceChildren();
      node(output, "p", error.message, "warn");
    }
  };
  function setMode(next) {
    mode = next;
    for (const button of root.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", button.dataset.mode === mode);
    source.hidden = mode === "retire";
    for (const [cls, hidden] of [["history", source.hidden], ["rules", mode !== "history"],
      ["timing", mode !== "timing"], ["retire", !source.hidden]]) {
      const section = $(".sim-" + cls);
      section.hidden = section.disabled = hidden;
    }
    render();
  }
  function startFor(n) {
    const end = history.rows.at(-1).date;
    return n ? monthly(end, -12 * n) : history.rows[0].date;
  }
  function windowSize(n) {
    field("start").value = startFor(n);
    field("end").value = history.rows.at(-1).date;
    buttons.forEach(b => b.setAttribute("aria-pressed", Number(b.dataset.years) === n));
    render();
  }
  function useHistory(next) {
    history = next;
    dirty = false;
    failure = "";
    const first = history.rows[0].date, last = history.rows.at(-1).date;
    for (const key of ["start", "end"]) {
      field(key).min = first;
      field(key).max = last;
    }
    $(".sim-unit").textContent = "Budget (" + history.currency + ")";
    buttons.forEach(b => { b.disabled = startFor(Number(b.dataset.years)) < first; });
    status.textContent = history.example
      ? "Offline example · Asset A, Asset B and Index are synthetic. Load history to request prices for the symbols above."
      : "Yahoo Finance via yfinance · " + history.names.join(" / ") + " · " + history.currency +
        " · Common dates " + first + " – " + last + "." +
        (history.fx.length ? " Latest FX closes via USD · " + history.fx.join(", ") + "." : " Native prices.");
    windowSize(startFor(3) >= first ? 3 : 0);
  }
  source.oninput = () => {
    dirty = true;
    failure = "";
    status.textContent = "Choose a common base for mixed currencies. Only shared trading dates are used.";
    render();
  };
  source.querySelector(".border").onclick = () => { source.reset(); useHistory(exampleHistory()); };
  source.onsubmit = async event => {
    event.preventDefault();
    if (loading) return;
    loading = true;
    failure = "";
    status.textContent = "Loading daily history…";
    const names = [...source.querySelectorAll("input")].map(el => el.value.trim().toUpperCase());
    const target = source.elements.namedItem("base").value;
    for (const el of source.elements) el.disabled = true;
    render();
    try {
      check(names.every(s => /^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(s)), "Check the symbols and any exchange suffixes.");
      const data = new Map();
      await Promise.all([...new Set(names)].map(async name => {
        const params = new URLSearchParams({symbol: name});
        if (target) params.set("currency", target);
        const res = await fetch("/api/market?" + params, {signal: AbortSignal.timeout(60000)});
        const body = await res.json();
        check(res.ok && body.symbol === name, name + " · " + (body.error || "Unable to verify history."));
        data.set(name, body);
      }));
      useHistory(alignHistory(names.map(s => data.get(s)), target));
    } catch (error) {
      status.textContent = "No comparison loaded. Check each symbol or switch to the example.";
      failure = error.name === "Error" ? error.message : "Could not reach the market feed. Try again.";
    } finally {
      for (const el of source.elements) el.disabled = false;
      loading = false;
      render();
    }
  };
  for (const button of root.querySelectorAll("[data-mode]")) button.onclick = () => setMode(button.dataset.mode);
  for (const button of buttons) button.onclick = () => windowSize(Number(button.dataset.years));
  settings.onsubmit = e => { e.preventDefault(); render(); };
  settings.oninput = e => {
    if (e.target.type === "date") buttons.forEach(b => b.setAttribute("aria-pressed", false));
    clearTimeout(timer);
    timer = setTimeout(render, 160);
  };
  setMode("history");
  useHistory(history);
}
