import {plan, cents, suggestSplit, readPlanFile, writePlanFile} from "./plan.mjs";
import {accountsFor, presets, scenarioFor, maxExtras, currencies} from "./presets.mjs";
import {openMarket, resetMarketScenario} from "./market.mjs";

const $ = id=>document.getElementById(id);
const money = n=>(n/100).toLocaleString("en-US", {style:"currency", currency:setup.currency||"USD", maximumFractionDigits:2, minimumFractionDigits:n%100?2:0});
const signed = n=>n>0 ? "+"+money(n) : n===0 ? "—" : money(n);
const mark = color=>`<i class="dot" style="background:${color}"></i>`;
const input = (key, label)=>`<span class="currency"><input id="${key}" aria-label="${label}" inputmode="decimal" maxlength="16" autocomplete="off" placeholder="0"></span>`;
const field = (key, label)=>`<label class="field" for="${key}">${label}${input(key,label)}</label>`;
const slider = (key,label,min,max)=>`<div class="slider">
  <label for="${key}">${label}<output for="${key}" id="${key}Out"></output></label>
  <input type="range" min="${min}" max="${max}" id="${key}"></div>`;
let setup, values, accounts, current;
let demo=true, dirty=false, view="after";
const escapeText = value=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");

$("cashInputs").innerHTML = field("cash","Cash & savings")+field("newMoney","New money")+
  field("expenses","Monthly essentials")+slider("months","Emergency reserve",1,24)+field("upcoming","Upcoming expenses");
$("extraInputs").innerHTML = field("outside","Emergency cash elsewhere")+field("debt","Debt payment set aside")+
  '<p class="small">Only include outside cash available for emergencies. Add one-time debt payments beyond monthly essentials.</p>';
$("splitInputs").innerHTML = slider("investPct","Share to invest",0,100)+'<p id="available" class="small"></p>'+
  slider("managedPct","Core share of remainder",0,100)+'<p id="breakdown" class="small"></p>';
const mainInputs = [...document.querySelectorAll("#cashInputs input, #extraInputs input, #splitInputs input")];

function reflectSetup() {
  accounts=accountsFor(setup);
  $("preset").value=setup.preset;
  const currency=setup.currency||"USD";
  $("currency").value=currency;
  $("currency").disabled=setup.preset!=="general";
  $("units").textContent=currency;
  const symbol=new Intl.NumberFormat("en-US",{style:"currency",currency}).formatToParts(1).find(p=>p.type==="currency").value;
  document.documentElement.style.setProperty("--unit",JSON.stringify(symbol));
  $("cash").setAttribute("aria-label",accounts[0].label);
  $("cash").closest("label").firstChild.textContent=accounts[0].label;
  $("targetHelp").textContent="Use the stock percentage in "+accounts[1].label+
    ". The target covers existing and new money in this core portfolio and "+accounts[2].label+" only. The second allocation is treated as all bonds.";
  $("accountNotes").innerHTML=accounts.map(a=>`<p><b>${mark(a.color)}${escapeText(a.label)}</b><br>${a.note}</p>`).join("");
  $("providerLinks").hidden=setup.preset!=="wealthfront";
}

function format(el,value) {
  el.value = el.type==="range" ? value : String(value).replace(/\B(?=(\d{3})+(?!\d))/g,",");
  el.removeAttribute("aria-invalid");
}
function read(el) {
  const raw = el.value.trim();
  if (el.type==="range") return raw;
  if (raw.includes(",") && !/^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(raw)) return "invalid";
  return raw.replaceAll(",","");
}
function valid(el) {
  try { cents(read(el)); el.removeAttribute("aria-invalid"); return true; }
  catch { el.setAttribute("aria-invalid","true"); return false; }
}
function bindAmount(el,onChange) {
  if (el.type!=="range") {
    el.onfocus=()=>{ if (valid(el)) el.value=read(el); el.select(); };
    el.onblur=()=>{ if (el.value==="") el.value="0"; if (valid(el)) format(el,String(cents(read(el))/100)); el.dispatchEvent(new Event("input")); };
  }
  el.oninput=()=>{ valid(el); onChange(); };
}
for (const el of mainInputs) bindAmount(el,()=>{
  if (read(el)!==values[el.id]) dirty=true;
  values[el.id]=read(el);
  render();
});

function updateSliders() {
  for (const key of ["months","investPct","managedPct"]) {
    const el=$(key);
    $(key+"Out").textContent=el.value+(key==="months"?(el.value==="1"?" month":" months"):"%");
    el.style.setProperty("--progress",((el.value-el.min)/(el.max-el.min)*100)+"%");
  }
}

function summary(p) {
  const ready=p.v.expenses>0;
  const result=ready ? money(p.gap||p.surplus) : "—";
  const headline=!ready?"Cash needs":p.gap?"Cash shortfall":"Available after reserves";
  const text=!ready?"Add your monthly essentials to get started.":p.gap?
    "Keep available funds in Cash. Your reserve still needs "+money(p.gap)+".":
    money(p.emergency-p.offset)+" for emergencies and "+money(p.v.upcoming+p.v.debt)+" for planned costs.";
  return `<div class="heroText"><div class="heroLabel">${headline}</div><div class="big">${result}</div>
    <div class="heroNote">${text}</div></div>
    <div class="heroRight"><span>Cash + new money</span><strong>${money(p.available)}</strong>
    <span>Cash target</span><strong>${ready?money(p.reserve):"—"}</strong></div>`;
}

function accountMix(p) {
  const rows=p.rows.filter(r=>r[view]>0).sort((a,b)=>b[view]-a[view]);
  const total=view==="before" ? p.total-p.v.newMoney : p.total;
  let offset=0;
  const arcs=rows.map(r=>{
    const length=r[view]/total*100, gap=rows.length>1?Math.min(0.56,length*0.15):0;
    const arc=`<circle cx="100" cy="100" r="83" pathLength="100" stroke="${r.color}" stroke-width="27" fill="none"
      stroke-dasharray="${length-gap} ${100-length+gap}" stroke-dashoffset="${-offset-gap/2}"/>`;
    offset+=length; return arc;
  }).join("");
  const list=rows.map(r=>`<div class="legendRow"><span>${mark(r.color)}${escapeText(r.label)}</span>
    <span class="muted">${Number((r[view]/total*100).toFixed(1))}%</span><b>${money(r[view])}</b></div>`).join("");
  $("mix").innerHTML=`<div class="donut">
      <svg viewBox="0 0 200 200" aria-hidden="true">${arcs||'<circle cx="100" cy="100" r="83" stroke="#e7ece8" stroke-width="27" fill="none"/>'}</svg>
      <div><span>${view==="after"?"Planned total":"Current total"}</span>
      <strong style="font-size:${Math.min(29,207/money(total).length)}px">${money(total)}</strong></div>
    </div>
    <div class="accountList">${list||'<p class="muted">No balances entered yet.</p>'}</div>`;
}

function movements(p) {
  const rows=p.rows.filter(r=>r.before || r.change || r.id==="cash");
  $("moves").innerHTML=`<p class="small">${money(p.v.newMoney)} in new money. ${money(p.spending)} goes from available cash to investments.</p>
    <div class="scroll"><table><thead><tr><th>Account</th><th>Current</th><th>Net change</th><th>Planned</th></tr></thead>
    <tbody>${rows.map(r=>`<tr><td>${escapeText(r.label)}</td><td>${money(r.before)}</td>
    <td class="${r.change>0?"positive":""}">${signed(r.change)}</td><td><b>${money(r.after)}</b></td></tr>`).join("")}</tbody></table></div>
    <p class="small">${p.errors.length?"Investment deposits are paused.":p.gap?"Cash needs come first.":
      money(p.surplus-p.spending)+" of your surplus stays in Cash."} No transactions are placed.</p>
    ${p.warnings.map(w=>`<p class="small warn">${escapeText(w)}</p>`).join("")}`;
}

function matchTarget() {
  const managed=$("managedStock").valueAsNumber, target=$("targetStock").valueAsNumber;
  const result=current && suggestSplit(current,managed,target);
  $("useTarget").disabled=!result;
  if (!result) {
    $("suggestion").textContent=current?.flexible
      ? "Enter a core stock share above zero and a target. Use whole percentages up to 100."
      : "A positive amount must remain after optional deposits.";
    return;
  }
  const {managedPct,achievedPct,minPct,maxPct}=result;
  $("suggestion").textContent="With this deposit, stocks can be "+minPct.toFixed(1)+"% to "+maxPct.toFixed(1)+
    "%. The closest split puts "+managedPct+"% of the remainder into "+accounts[1].label+" and "+(100-managedPct)+
    "% into "+accounts[2].label+", bringing stocks to "+achievedPct.toFixed(1)+"%.";
  return result;
}
$("managedStock").oninput=$("targetStock").oninput=matchTarget;
$("useTarget").onclick=()=>{
  const result=matchTarget();
  if (!result) return;
  $("managedPct").value=result.managedPct;
  $("stockWeight").value=$("managedStock").valueAsNumber;
  $("managedPct").dispatchEvent(new Event("input"));
  $("target").open=false;
};

function render() {
  updateSliders();
  try { current=plan(values,setup); }
  catch(error) {
    current=null; matchTarget();
    $("alerts").textContent=error.message;
    $("cashSummary").textContent="Check the highlighted amount to see your plan.";
    for (const key of ["mix","moves","available","breakdown"]) $(key).replaceChildren();
    return;
  }
  const p=current;
  $("cashSummary").innerHTML=summary(p);
  $("alerts").textContent=p.errors.join(" ");
  $("available").textContent=money(p.budget)+" budget · "+money(p.earmarked)+" in optional deposits";
  $("breakdown").textContent=money(p.deposits.managed)+" to "+accounts[1].label+" and "+money(p.deposits.bonds)+" to "+accounts[2].label+".";
  accountMix(p); movements(p); matchTarget();
}

function reset(saved=null) {
  resetMarketScenario();
  const source=saved || scenarioFor($("preset").value, demo);
  setup=source.setup;
  if (!saved && setup.preset==="general" && $("currency").value!=="USD") setup.currency=$("currency").value;
  values={...source.fields};
  dirty=!!saved;
  reflectSetup();
  $("target").open=false;
  $("targetStock").value=demo?"50":"";
  $("managedStock").value=demo?"70":"";
  $("stockWeight").value=70;
  $("usWeight").value=60;
  for(const el of mainInputs) format(el,values[el.id]);
  document.querySelectorAll(".mode").forEach(el=>el.textContent=demo?"Example plan":"Your plan");
  $("start").firstChild.textContent=demo?"Start my plan ":"Reset plan ";
  $("extras").open=false;
  $("mixToggle").querySelector('[data-view="after"]').click();
  render();
}
for (const code of currencies) $("currency").add(new Option(code,code));
$("currency").onchange=()=>{
  if ((dirty || !demo) && !confirm("Currency changes start a new plan. Save your existing numbers before changing. Continue?")) {
    $("currency").value=setup.currency||"USD";
    return;
  }
  reset();
};
$("preset").onchange=()=>{
  if ((dirty || !demo) && !confirm("Changing account templates clears the current plan. Continue?")) {
    $("preset").value=setup.preset;
    return;
  }
  reset();
};
$("start").onclick=()=>{
  if ((!demo || dirty) && !confirm(demo?"Clear the example and your edits to start a blank plan?":"Clear this tab’s numbers and restore the example?")) return;
  demo=!demo;
  reset(); $("cash").focus();
};
$("mixToggle").onclick=e=>{
  if (!e.target.dataset.view) return;
  view=e.target.dataset.view;
  for(const b of $("mixToggle").children) b.setAttribute("aria-pressed",b.dataset.view===view);
  if(current) accountMix(current);
};
// Keep edits inside the dialog until Apply. Reindex extra rows in DOM order
// so cancelling or removing a row cannot move its dollars to another account.
function preview() {
  const nextSetup={...setup,labels:{cash:$("cashLabel").value},extra:[]};
  for (const id of ["managed","bonds"]) nextSetup.labels[id]=$(id+"Label").value;
  const next={...values};
  for (const key of Object.keys(next)) if (/^(add_)?extra\d+$/.test(key)) delete next[key];
  for (const el of document.querySelectorAll("#accountFields .currency input,#room input")) next[el.id]=read(el);
  for (const row of $("additional").children) {
    const [name,balance,deposit]=row.querySelectorAll("input");
    const id="extra"+nextSetup.extra.length;
    nextSetup.extra.push(name.value);
    next[id]=read(balance);
    next["add_"+id]=read(deposit);
  }
  $("add").disabled=nextSetup.extra.length>=maxExtras;
  try {
    const p=plan(next,nextSetup);
    $("preview").textContent=money(p.earmarked)+" requested of "+money(p.budget)+" budget. "+p.errors.join(" ");
    $("apply").disabled=false;
    return {fields:next,setup:nextSetup};
  } catch(error) { $("preview").textContent=error.message; $("apply").disabled=true; }
}
let serial=0;
function addExtra(label="",balance="0",deposit="0") {
  const id="custom"+(++serial);
  const row=document.createElement("div");
  row.className="editorRow extra";
  row.innerHTML=`<input class="name" maxlength="36" placeholder="Account name" aria-label="Extra account name" autocomplete="off">
    ${input(id,"Extra account balance")}${input("add_"+id,"Extra account deposit")}
    <button class="remove" aria-label="Remove extra account" title="Remove account">×</button>`;
  $("additional").append(row);
  const name=row.querySelector(".name");
  name.value=label;
  name.oninput=preview;
  for(const [key,v] of [[id,balance],["add_"+id,deposit]]) {
    format($(key),v);
    bindAmount($(key),preview);
  }
  row.querySelector("button").onclick=()=>{ row.remove(); preview(); };
  return name;
}
$("add").onclick=()=>{ addExtra().focus(); preview(); };
$("manage").onclick=$("editAccounts").onclick=()=>{
  const fixed=presets[setup.preset].accounts;
  $("cashLabel").value=accounts[0].label;
  $("accountFields").innerHTML=`<div class="editorRow small"><span>Account</span><span>Current (${setup.currency||"USD"})</span><span>Deposit (${setup.currency||"USD"})</span></div>`+
    fixed.slice(1).map((a,i)=>`<div class="editorRow">
      ${i<2 ? `<input id="${a.id}Label" class="name" aria-label="${i===0?"Core":"Bond"} account name" maxlength="36" autocomplete="off">`:
      `<label for="${a.id}">${mark(a.color)}${escapeText(a.label)}</label>`}
      ${input(a.id,a.label+" balance")}
      ${i<2 ? '<span class="small">Uses split</span>' : input("add_"+a.id,a.label+" deposit")}
    </div>`).join("");
  for (const a of accounts.slice(1,3)) $(a.id+"Label").value=a.label;
  $("retirementFields").hidden=!("iraRoom" in values);
  $("room").innerHTML="iraRoom" in values ? field("iraRoom","Verified remaining traditional + Roth IRA room") : "";
  for (const el of document.querySelectorAll("#accountFields .currency input,#room input")) {
    format(el,values[el.id]); bindAmount(el,preview);
  }
  for (const id of ["cashLabel","managedLabel","bondsLabel"]) $(id).oninput=preview;
  $("additional").replaceChildren();
  setup.extra.forEach((name,i)=>addExtra(name,values["extra"+i],values["add_extra"+i]));
  preview(); $("editor").showModal(); $("editor").scrollTop=0;
};
$("apply").onclick=()=>{
  const next=preview(); if (!next) return;
  values=next.fields; setup=next.setup; dirty=true;
  reflectSetup(); $("editor").close(); render();
};
$("accountGuide").onclick=()=>$("guide").showModal();
$("privacy").onclick=()=>{
  $("fileStatus").textContent="";
  $("save").disabled=!current;
  $("privacyInfo").showModal();
};
$("save").onclick=()=>{
  if (!current) return;
  const content=writePlanFile(values,setup,demo);
  const href=URL.createObjectURL(new Blob([content],{type:"application/json"}));
  const a=document.createElement("a");
  a.download="grove-plan.local.json";
  a.href=href; a.click();
  setTimeout(()=>URL.revokeObjectURL(href),1000);
  $("fileStatus").textContent="The file includes the planner inputs only. Market scenarios are temporary.";
};
$("load").onclick=()=>{ $("file").value=""; $("file").click(); };
$("file").onchange=async()=>{
  const file=$("file").files[0];
  if (!file) return;
  try {
    if (file.size>16000) throw new Error();
    const saved=readPlanFile(await file.text());
    if (!confirm("Replace this tab’s planner inputs with the saved plan?")) return;
    demo=saved.example; reset(saved); $("privacyInfo").close();
    if (location.hash==="#market") location.hash="plan";
  } catch {
    $("fileStatus").textContent="Unable to open this file. Use a valid Grove plan saved from this dashboard.";
  }
};
$("printPage").onclick=()=>window.print();
for (const el of document.querySelectorAll(".close")) el.onclick=()=>el.closest("dialog").close();
const destinations={
  plan:"navPlan",holdings:"navHoldings",market:"navMarket",agents:"navAgents",simulate:"navSimulate"
};
const mount={
  holdings:async root=>(await import("./holdings.mjs")).mountHoldings(root),
  agents:async root=>(await import("./agents.mjs")).mountAgents(root),
  simulate:async root=>(await import("./simulate.mjs")).mountSimulate(root)
};
const loaded=new Set();
async function route() {
  const hash=location.hash.slice(1);
  const active=Object.hasOwn(destinations,hash)?hash:"plan";
  for (const [id,link] of Object.entries(destinations)) {
    $(id).hidden=active!==id;
    if (active===id) $(link).setAttribute("aria-current","page");
    else $(link).removeAttribute("aria-current");
  }
  window.scrollTo(0,0);
  if (active==="market") openMarket(current, demo, setup.currency||"USD");
  if (!mount[active] || loaded.has(active)) return;
  loaded.add(active);
  try { await mount[active]($(active)); }
  catch {
    loaded.delete(active);
    $(active).textContent="Could not load this view. Check the server and reopen the tab.";
  }
}
$("quit").onclick=async()=>{
  if (!confirm("Quit Grove? Save any plan or portfolio files before closing.")) return;
  const result=await fetch("/api/quit",{method:"POST",headers:{"X-Grove-Desktop":"quit"}});
  if(result.ok) document.body.textContent="Grove has stopped. You can close this tab.";
};
window.addEventListener("hashchange",route);
reset(); route();
