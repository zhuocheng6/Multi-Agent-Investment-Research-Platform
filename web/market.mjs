import {renderChart} from "./chart.mjs";
import {cents, exposure, installments, replay} from "./plan.mjs";

const $ = id=>document.getElementById(id);
const pct = n=>n==null ? "—" : (n*100).toFixed(2)+"%";
let displayCurrency="USD", generation=0;
const amountText = n=>(n/100).toLocaleString("en-US",{style:"currency",currency:displayCurrency,maximumFractionDigits:2,minimumFractionDigits:n%100?2:0});
const date = s=>new Date(s+"T00:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const assets = {
  VTI:["US stocks","#116653"], VXUS:["International stocks","#9674c9"],
  BND:["US bonds","#d38a32"], SGOV:["0–3 month Treasuries","#4087ba"]
};
const symbols = Object.keys(assets);
const custom = ["Comparison","#bc4c68"];
const asset = s=>Object.hasOwn(assets,s) ? assets[s] : custom;
const data=new Map(), problems=new Map(), pending=new Set(), hidden=new Set();
let current, period="1Y", compare="", pace=1, last=0, example=true, hypothetical=false;
const displayed=()=>compare ? [...symbols,compare] : symbols;
const part=s=>data.get(s)?.periods[period];

function buttons(id,choices,active,choose) {
  $(id).replaceChildren();
  for (const [key,label] of choices) {
    const button=document.createElement("button");
    button.type="button";
    button.textContent=label;
    button.setAttribute("aria-pressed",key===active);
    button.onclick=()=>{
      for (const b of $(id).children) b.setAttribute("aria-pressed",b===button);
      choose(key);
    };
    $(id).append(button);
  }
}
buttons("periods",["1M","3M","1Y","3Y"].map(k=>[k,k]),period,k=>{period=k; draw();});

$("modelSource").innerHTML=`
  <div id="sourceChoice" class="toggle" role="group" aria-label="Deposit source"></div>
  <label id="amountField" class="field" for="customAmount" hidden><span id="currencyLabel">Amount (USD)</span>
    <span class="currency"><input id="customAmount" inputmode="decimal" autocomplete="off"
      maxlength="16" placeholder="0" aria-describedby="modelHelp"></span>
  </label>`;
$("customAmount").oninput=scenario;
$("budget").setAttribute("role","status");

function resetPace() {
  pace=1;
  buttons("pace",[[1,"Now"],[3,"3 mo"],[6,"6 mo"],[12,"12 mo"]],pace,k=>{pace=k; scenario();});
}

function useSource(isCustom) {
  if (hypothetical===isCustom) return;
  hypothetical=isCustom;
  resetPace();
  scenario();
  if (isCustom) $("customAmount").focus();
}

export function resetMarketScenario() {
  current=null;
  hypothetical=false;
  $("customAmount").value="";
  $("customAmount").removeAttribute("aria-invalid");
  $("customStocks").value=70;
  $("customUS").value=60;
  buttons("sourceChoice",[[false,"My plan"],[true,"Custom amount"]],false,useSource);
  resetPace();
  scenario();
}

function assumption(key,label,initial) {
  const wrapper=document.createElement("div");
  wrapper.className="slider";
  wrapper.innerHTML=`<label for="${key}">${label}<output id="${key}Out"></output></label>
    <input type="range" id="${key}" value="${initial}" min="0" max="100">`;
  $("assumptions").append(wrapper);
  $(key).oninput=()=>scenario();
}
assumption("stockWeight","Stocks in core portfolio",70);
assumption("usWeight","US share of stocks",60);
assumption("customStocks","Stock share of amount",70);
assumption("customUS","US share of stocks",60);

function customDeposit() {
  const input=$("customAmount"), raw=input.value.trim();
  let amount=0;
  try {
    const grouped=/^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(raw);
    amount=cents(grouped?raw.replaceAll(",",""):raw);
  } catch { /* An incomplete amount keeps the model empty. */ }
  input.setAttribute("aria-invalid",raw!=="" && !amount);
  return {flexible:amount,deposits:{managed:amount,bonds:0}};
}

function scenario() {
  const p=hypothetical ? customDeposit() : current;
  const valid=!!p && !p.errors?.length && p.flexible>0;
  $("amountField").hidden=!hypothetical;
  $("customAmount").disabled=!hypothetical;
  $("assumptions").hidden=!valid;
  $("pace").hidden=!valid;
  const accountLabel=id=>current.rows.find(row=>row.id===id).label;
  $("modelHelp").textContent=hypothetical
    ? "This hypothetical amount is separate from your plan. The remainder after stocks goes to bonds."
    : valid ? "Only new deposits to "+accountLabel("managed")+" and "+accountLabel("bonds")+" are modeled. The second account is treated as all bonds."
    : "Use Custom amount to explore any deposit independently of the plan.";
  if (!valid) {
    $("budget").textContent=hypothetical ? "Enter a positive amount with up to two decimal places."
      : p?.gap ? "Your cash target is short by "+amountText(p.gap)+"."
      : "Set a positive core or bond deposit in your plan to model it here.";
    $("historyResult").replaceChildren(); $("schedule").replaceChildren();
    return;
  }
  const keys=hypothetical ? ["customStocks","customUS"] : ["stockWeight","usWeight"];
  for (const id of ["stockWeight","usWeight","customStocks","customUS"]) {
    $(id).closest(".slider").hidden=!keys.includes(id);
  }
  for (const id of keys) {
    $(id+"Out").textContent=$(id).value+"%";
    $(id).style.setProperty("--progress",$(id).value+"%");
  }
  const allocation=exposure(p,...keys.map(id=>Number($(id).value)));
  const replayed=replay(allocation,Object.fromEntries(data),period);
  const source=hypothetical?"Hypothetical amount":example?"Example amount":"Planned amount";
  $("budget").innerHTML=`<strong class="amount">${amountText(p.flexible)}</strong><span class="small">${source} · adjustable assumptions</span>`;
  const breakdown=Object.entries(allocation).map(([s,amount])=>`<div class="mini"><span>${asset(s)[0]} · ${s}</span><b>${amountText(amount)}</b></div>`).join("");
  $("historyResult").innerHTML=breakdown+(replayed?
    `<div class="result"><b>Historical replay · ${period}</b>
      <p>Invested at the start, this mix would have ${replayed.change<0?"lost":"gained"} <b>${amountText(Math.abs(replayed.change))}</b> by ${date(replayed.end)}. Its worst decline from a peak was <b>${pct(Math.abs(replayed.drawdown))}</b>.</p>
      <small>Buy and hold from ${date(replayed.start)}. No rebalancing. This illustration simplifies all holdings to three ETFs.</small></div>`
    : '<p class="small">Replay needs complete, matching, recent history for the selected mix.</p>');
  const schedule=hypothetical ? [["Hypothetical deposit",p.flexible]] :
    ["managed","bonds"].filter(id=>p.deposits[id]).map(id=>[accountLabel(id),p.deposits[id]]);
  $("schedule").replaceChildren(...schedule.map(([label,amount])=>{
    const parts=installments(amount,pace);
    const extra=parts.filter(value=>value>parts.at(-1)).length;
    const summary=extra ? extra+" × "+amountText(parts[0])+", then "+(pace-extra)+" × "+amountText(parts.at(-1)) :
      (pace>1?pace+" × ":"")+amountText(parts[0]);
    const row=document.createElement("p"), value=document.createElement("b");
    value.textContent=summary;
    row.append(label,document.createElement("br"),value);
    return row;
  }));
}

function readout() {
  const comparable=symbols.every(s=>part(s) && !data.get(s).stale &&
    part(s).start===part("VTI").start && part(s).end===part("VTI").end);
  if (!comparable) {
    $("marketRead").textContent="The comparison needs matching, recent history for all four markets.";
    return;
  }
  const us=part("VTI"), intl=part("VXUS"), bonds=part("BND"), bills=part("SGOV");
  const text=`Over ${period}, US stocks returned ${pct(us.return)} and international stocks returned ${pct(intl.return)}. US stocks fell as much as ${pct(Math.abs(us.max_drawdown))} from a peak. US bonds returned ${pct(bonds.return)}, compared with ${pct(bills.return)} for short Treasury bills.`;
  $("marketRead").innerHTML=`<p>${text}</p><p>If a decline like that would force you to sell for upcoming expenses, revisit your cash target. For longer goals, compare your current holdings with your intended mix before directing new deposits. A recent winner can reverse.</p>`;
}

function draw() {
  const ready=displayed().filter(s=>part(s) && !data.get(s).stale);
  const base=part(ready[0]);
  const aligned=ready.filter(s=>part(s).start===base.start && part(s).end===base.end);
  const lines=aligned.filter(s=>!hidden.has(s)).map(symbol=>({symbol,color:asset(symbol)[1],series:part(symbol).series}));
  $("growthTitle").textContent="Growth of 100 "+displayCurrency;
  renderChart($("plot"),lines,displayCurrency);
  if (!lines.length) $("plot").textContent=pending.size?"Loading daily prices…":aligned.length?"Select a series below.":"No comparable history available.";
  $("dates").textContent=base ? date(base.start)+" – "+date(base.end)+" · Adjusted closes, "+displayCurrency : "Waiting for matching dates";
  $("legend").replaceChildren();
  for (const s of aligned) {
    const el=document.createElement("button");
    el.innerHTML=`<i class="dot" style="background:${asset(s)[1]}"></i>${s} <b>${pct(part(s).return)}</b>`;
    el.setAttribute("aria-pressed",!hidden.has(s));
    el.onclick=()=>{ if(hidden.has(s)) hidden.delete(s); else hidden.add(s); draw(); };
    $("legend").append(el);
  }
  const alerts=displayed().flatMap(s=>{
    if (problems.has(s)) return [s+" · "+problems.get(s)];
    const list=(data.get(s)?.warnings||[]).filter(msg=>!msg.startsWith("Insufficient") || !part(s)).map(msg=>s+" · "+msg);
    if(ready.includes(s)&&!aligned.includes(s)) list.push(s+" omitted from chart due to different dates.");
    return list;
  });
  const loadedAt=displayed().map(s=>data.get(s)?.fetched_at).filter(Boolean).sort()[0];
  $("marketStatus").textContent=(pending.size?"Loading "+[...pending].join(", ")+"… ":"")+
    "Yahoo Finance via yfinance"+(loadedAt?" · Oldest fetch "+new Date(loadedAt).toLocaleString():"")+". "+alerts.join(" ");
  $("marketStatus").classList.toggle("warn",alerts.length>0);
  $("reload").disabled=pending.size>0;
  $("returns").innerHTML=`<thead><tr><th>Market</th><th>Close</th><th>${period} return</th><th>Volatility</th><th>Drawdown</th></tr></thead>
    <tbody>${displayed().map(s=>{
      const info=data.get(s), p=part(s);
      return `<tr><td><a href="https://finance.yahoo.com/quote/${s}/history/" target="_blank" rel="noreferrer">${s} ↗</a>
        <small>${asset(s)[0]}</small></td>
        <td>${info?amountText(Math.round(info.close*100)):"—"}<small>${info?(info.stale?"Stale · ":"")+info.as_of:""}</small></td>
        <td class="${p?(p.return>0?"positive":p.return<0?"negative":""):""}">${pct(p?.return)}</td>
        <td>${pct(p?.volatility)}</td><td>${pct(p?.max_drawdown)}</td></tr>`;
    }).join("")}</tbody>`;
  $("clearTicker").hidden=!compare;
  const c=data.get(compare);
  const fxNote=c?.fx_dates && Object.keys(c.fx_dates).length ?
    " · Local close "+c.native_close.toFixed(2)+" "+c.native_currency+" · FX "+
    Object.entries(c.fx_dates).map(([s,d])=>s+" "+d).join(", ") : "";
  if (compare) $("tickerInfo").textContent=c ? c.name+fxNote+" · "+(part(compare)?.excess_return==null?"No matched VTI comparison.":
    "Return minus VTI over "+period+" was "+(part(compare).excess_return*100).toFixed(2)+" percentage points.") :
    problems.get(compare)||"Checking ticker…";
  readout(); scenario();
}

async function load(symbol,refresh=false) {
  if (pending.has(symbol)) return;
  const requestGeneration=generation;
  pending.add(symbol); problems.delete(symbol); data.delete(symbol);
  try {
    const res=await fetch("/api/market?symbol="+encodeURIComponent(symbol)+"&currency="+displayCurrency+(refresh?"&refresh=1":""),{signal:AbortSignal.timeout(35000)});
    const body=await res.json();
    if (requestGeneration!==generation) return;
    if (!res.ok || body.symbol!==symbol || body.currency!==displayCurrency) problems.set(symbol,body.error||"Price data unavailable.");
    else data.set(symbol,body);
  } catch { if (generation===requestGeneration) problems.set(symbol,"Unable to reach the market feed. Try refreshing."); }
  finally { if (generation===requestGeneration) { pending.delete(symbol); draw(); } }
}
async function refreshAll(refresh) {
  last=Date.now();
  const actions=displayed().map(s=>load(s,refresh));
  draw(); await Promise.all(actions);
}
$("reload").onclick=()=>refreshAll(true);
$("compare").onsubmit=e=>{
  e.preventDefault();
  const symbol=$("ticker").value.trim().toUpperCase();
  if (!/^([A-Z]{1,5}|[A-Z]{1,3}-[A-Z]|[A-Z0-9][A-Z0-9-]{0,11}\.(TO|L|DE|PA|AX|T|HK|NS))$/.test(symbol) || symbols.includes(symbol)) {
    $("tickerInfo").textContent=symbols.includes(symbol)?"Already included above.":"Try BRK-B or an international listing such as SAP.DE.";
    return;
  }
  if(compare) { data.delete(compare); hidden.delete(compare); problems.delete(compare); }
  compare=symbol; $("ticker").value=symbol;
  load(symbol); draw();
};
$("clearTicker").onclick=()=>{
  data.delete(compare); hidden.delete(compare); problems.delete(compare);
  compare=""; $("ticker").value=""; $("tickerInfo").textContent=""; draw();
};
export function openMarket(p,demo,currency="USD") {
  if (displayCurrency!==currency) {
    displayCurrency=currency; generation++; last=0;
    data.clear(); pending.clear(); problems.clear();
    $("currencyLabel").textContent="Amount ("+currency+")";
  }
  if (current!==p || example!==demo || !$("sourceChoice").children.length) resetMarketScenario();
  current=p; example=demo;
  if(Date.now()-last>900000) refreshAll(false);
  else draw();
}
