import {renderChart} from "./chart.mjs";
import {exposure, installments, replay} from "./plan.mjs";

const $ = id=>document.getElementById(id);
const pct = n=>n==null ? "—" : (n*100).toFixed(2)+"%";
const usd = n=>(n/100).toLocaleString("en-US",{style:"currency",currency:"USD",minimumFractionDigits:n%100?2:0});
const date = s=>new Date(s+"T00:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"});
const assets = {
  VTI:["US stocks","#116653"], VXUS:["International stocks","#9674c9"],
  BND:["US bonds","#d38a32"], SGOV:["0–3 month Treasuries","#4087ba"]
};
const symbols = Object.keys(assets);
const custom = ["Comparison","#bc4c68"];
const asset = s=>Object.hasOwn(assets,s) ? assets[s] : custom;
const data=new Map(), problems=new Map(), pending=new Set(), hidden=new Set();
let current, period="1Y", compare="", pace=1, last=0, example=true;
const displayed=()=>compare ? [...symbols,compare] : symbols;
const part=s=>data.get(s)?.periods[period];

function buttons(id,choices,active,choose) {
  $(id).replaceChildren();
  for (const [key,label] of choices) {
    const button=document.createElement("button");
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
buttons("pace",[[1,"Now"],[3,"3 mo"],[6,"6 mo"],[12,"12 mo"]],pace,k=>{pace=k; scenario();});

function assumption(key,label,initial) {
  const wrapper=document.createElement("div");
  wrapper.className="slider";
  wrapper.innerHTML=`<label for="${key}">${label}<output id="${key}Out"></output></label>
    <input type="range" id="${key}" value="${initial}" min="0" max="100">`;
  $("assumptions").append(wrapper);
  $(key).oninput=()=>scenario();
}
assumption("stockWeight","Stocks in managed portfolio",70);
assumption("usWeight","US share of stocks",60);

function scenario() {
  const valid=current && !current.errors.length && current.flexible>0;
  $("assumptions").hidden=!valid;
  $("pace").hidden=!valid;
  if (!valid) {
    $("budget").textContent=current?.gap ? "Your cash target is short by "+usd(current.gap)+"."
      : "Choose a positive two-account deposit in your plan to model it here.";
    $("historyResult").replaceChildren(); $("schedule").replaceChildren();
    return;
  }
  const keys=["stockWeight","usWeight"];
  for (const id of keys) {
    $(id+"Out").textContent=$(id).value+"%";
    $(id).style.setProperty("--progress",$(id).value+"%");
  }
  const p=current, allocation=exposure(p,...keys.map(id=>Number($(id).value)));
  const replayed=replay(allocation,Object.fromEntries(data),period);
  $("budget").innerHTML=`<strong class="amount">${usd(p.flexible)}</strong><span class="small">${example?"Example amount":"Planned amount"} · adjustable assumptions</span>`;
  const breakdown=Object.entries(allocation).map(([s,amount])=>`<div class="mini"><span>${asset(s)[0]} · ${s}</span><b>${usd(amount)}</b></div>`).join("");
  $("historyResult").innerHTML=breakdown+(replayed?
    `<div class="result"><b>Historical replay · ${period}</b>
      <p>Invested at the start, this mix would have ${replayed.change<0?"lost":"gained"} <b>${usd(Math.abs(replayed.change))}</b> by ${date(replayed.end)}. Its worst decline from a peak was <b>${pct(Math.abs(replayed.drawdown))}</b>.</p>
      <small>Buy and hold from ${date(replayed.start)}. No rebalancing. This illustration simplifies all holdings to three ETFs.</small></div>`
    : '<p class="small">Replay needs complete, matching, recent history for the selected mix.</p>');
  const byAccount=[["managed","Wealthfront Portfolio"],["bonds","Bond Portfolio"]]
    .filter(([id])=>p.deposits[id]).map(([id,label])=>[label,installments(p.deposits[id],pace)]);
  $("schedule").innerHTML=byAccount.map(([label,parts])=>{
    const extra=parts.filter(value=>value>parts.at(-1)).length;
    const summary=extra ? extra+" × "+usd(parts[0])+", then "+(pace-extra)+" × "+usd(parts.at(-1)) :
      (pace>1?pace+" × ":"")+usd(parts[0]);
    return `<p>${label}<br><b>${summary}</b></p>`;
  }).join("");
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
  renderChart($("plot"),lines);
  if (!lines.length) $("plot").textContent=pending.size?"Loading daily prices…":aligned.length?"Select a series below.":"No comparable history available.";
  $("dates").textContent=base ? date(base.start)+" – "+date(base.end)+" · Adjusted closes, USD" : "Waiting for matching dates";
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
    const list=(data.get(s)?.warnings||[]).map(msg=>s+" · "+msg);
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
        <td>${info?"$"+info.close.toFixed(2):"—"}<small>${info?(info.stale?"Stale · ":"")+info.as_of:""}</small></td>
        <td class="${p?(p.return>0?"positive":p.return<0?"negative":""):""}">${pct(p?.return)}</td>
        <td>${pct(p?.volatility)}</td><td>${pct(p?.max_drawdown)}</td></tr>`;
    }).join("")}</tbody>`;
  $("clearTicker").hidden=!compare;
  const c=data.get(compare);
  if (compare) $("tickerInfo").textContent=c ? c.name+" · "+(part(compare)?.excess_return==null?"No matched VTI comparison.":
    "Return minus VTI over "+period+" was "+(part(compare).excess_return*100).toFixed(2)+" percentage points.") :
    problems.get(compare)||"Checking ticker…";
  readout(); scenario();
}

async function load(symbol,refresh=false) {
  if (pending.has(symbol)) return;
  pending.add(symbol); problems.delete(symbol); data.delete(symbol);
  try {
    const res=await fetch("/api/market?symbol="+encodeURIComponent(symbol)+(refresh?"&refresh=1":""),{signal:AbortSignal.timeout(35000)});
    const body=await res.json();
    if (!res.ok || body.symbol!==symbol) problems.set(symbol,body.error||"Price data unavailable.");
    else data.set(symbol,body);
  } catch { problems.set(symbol,"Unable to reach the market feed. Try refreshing."); }
  finally { pending.delete(symbol); draw(); }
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
  if (!/^([A-Z]{1,5}|[A-Z]{1,3}-[A-Z])$/.test(symbol) || symbols.includes(symbol)) {
    $("tickerInfo").textContent=symbols.includes(symbol)?"Already included above.":"Enter a US ticker such as BRK-B.";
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
export function openMarket(p,demo) {
  current=p; example=demo;
  if(Date.now()-last>900000) refreshAll(false);
  else draw();
}
