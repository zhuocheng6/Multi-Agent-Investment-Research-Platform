import {accounts, plan, blank, example, cents, suggestSplit, readPlanFile} from "./plan.mjs";
import {openMarket} from "./market.mjs";

const $ = id=>document.getElementById(id);
const money = n=>(n/100).toLocaleString("en-US", {style:"currency", currency:"USD", minimumFractionDigits:n%100?2:0});
const signed = n=>n>0 ? "+"+money(n) : n===0 ? "—" : money(n);
const mark = color=>`<i class="dot" style="background:${color}"></i>`;
const input = (key, label)=>`<span class="currency"><input id="${key}" aria-label="${label}" inputmode="decimal" maxlength="16" autocomplete="off" placeholder="0"></span>`;
const field = (key, label)=>`<label class="field" for="${key}">${label}${input(key,label)}</label>`;
const slider = (key,label,min,max)=>`<div class="slider">
  <label for="${key}">${label}<output for="${key}" id="${key}Out"></output></label>
  <input type="range" min="${min}" max="${max}" id="${key}"></div>`;
let values = {...example}, demo = true, view = "after", current = null;

$("cashInputs").innerHTML = field("cash","Wealthfront Cash")+field("newMoney","New money")+
  field("expenses","Monthly essentials")+slider("months","Emergency reserve",1,24)+field("upcoming","Upcoming expenses");
$("extraInputs").innerHTML = field("outside","Emergency cash elsewhere")+field("debt","Debt payment set aside")+
  '<p class="small">Only include outside cash available for emergencies. Add one-time debt payments beyond monthly essentials.</p>';
$("splitInputs").innerHTML = slider("investPct","Share to invest",0,100)+'<p id="available" class="small"></p>'+
  slider("managedPct","Portfolio share of remainder",0,100)+'<p id="breakdown" class="small"></p>';
$("accountFields").innerHTML = `<div class="editorRow small"><span>Account</span><span>Current ($)</span><span>Deposit ($)</span></div>`+
  accounts.slice(1).map((a,i)=>`<div class="editorRow">
    <label for="${a.id}">${mark(a.color)}${a.label}</label>
    ${input(a.id,a.label+" balance")}
    ${i<2 ? '<span class="small">Uses split</span>' : input("add_"+a.id,a.label+" deposit")}
  </div>`).join("");
$("room").innerHTML = field("iraRoom","Verified remaining traditional + Roth IRA room");
$("accountNotes").innerHTML = accounts.map(a=>`<p><b>${mark(a.color)}${a.label}</b><br>${a.note}</p>`).join("");
const mainInputs = [...document.querySelectorAll("#cashInputs input, #extraInputs input, #splitInputs input")];
const dialogInputs = [...document.querySelectorAll("#editor input")];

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
for (const el of [...mainInputs,...dialogInputs]) {
  if (el.type!=="range") {
    el.onfocus=()=>{ if (valid(el)) el.value=read(el); el.select(); };
    el.onblur=()=>{ if (el.value==="") el.value="0"; if (valid(el)) format(el,String(cents(read(el))/100)); el.dispatchEvent(new Event("input")); };
  }
  if (mainInputs.includes(el)) {
    el.oninput=()=>{ values[el.id]=read(el); valid(el); render(); };
  } else el.oninput=()=>{ valid(el); preview(); };
}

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
  const list=rows.map(r=>`<div class="legendRow"><span>${mark(r.color)}${r.label}</span>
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
    <tbody>${rows.map(r=>`<tr><td>${r.label}</td><td>${money(r.before)}</td>
    <td class="${r.change>0?"positive":""}">${signed(r.change)}</td><td><b>${money(r.after)}</b></td></tr>`).join("")}</tbody></table></div>
    <p class="small">${p.errors.length?"Investment deposits are paused.":p.gap?"Cash needs come first.":
      money(p.surplus-p.spending)+" of your surplus stays in Cash."} No transactions are placed.</p>
    ${p.warnings.map(w=>`<p class="small warn">${w}</p>`).join("")}`;
}

function matchTarget() {
  const managed=$("managedStock").valueAsNumber, target=$("targetStock").valueAsNumber;
  const result=current && suggestSplit(current,managed,target);
  $("useTarget").disabled=!result;
  if (!result) {
    $("suggestion").textContent=current?.flexible
      ? "Enter a managed stock share above zero and a target. Use whole percentages up to 100."
      : "A positive amount must remain after optional deposits.";
    return;
  }
  const {managedPct,achievedPct,minPct,maxPct}=result;
  $("suggestion").textContent="With this deposit, stocks can be "+minPct.toFixed(1)+"% to "+maxPct.toFixed(1)+
    "%. The closest split puts "+managedPct+"% of the remainder into Wealthfront Portfolio and "+(100-managedPct)+
    "% into Bond Portfolio, bringing stocks to "+achievedPct.toFixed(1)+"%.";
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
  try { current=plan(values); }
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
  $("breakdown").textContent=money(p.deposits.managed)+" to Wealthfront Portfolio and "+money(p.deposits.bonds)+" to Bond Portfolio.";
  accountMix(p); movements(p); matchTarget();
}

function reset(saved=null) {
  values={...(saved || (demo?example:blank))};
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
$("start").onclick=()=>{
  if (!demo && !confirm("Clear this tab’s numbers and restore the example?")) return;
  demo=!demo;
  reset(); $("cash").focus();
};
$("mixToggle").onclick=e=>{
  if (!e.target.dataset.view) return;
  view=e.target.dataset.view;
  for(const b of $("mixToggle").children) b.setAttribute("aria-pressed",b.dataset.view===view);
  if(current) accountMix(current);
};
function preview() {
  const next={...values};
  for (const el of dialogInputs) next[el.id]=read(el);
  try {
    const p=plan(next);
    $("preview").textContent=money(p.earmarked)+" requested of "+money(p.budget)+" budget. "+p.errors.join(" ");
    $("apply").disabled=false;
    return next;
  } catch(error) { $("preview").textContent=error.message; $("apply").disabled=true; }
}
$("manage").onclick=$("editAccounts").onclick=()=>{
  for(const el of dialogInputs) format(el,values[el.id]);
  preview(); $("editor").showModal(); $("editor").scrollTop=0;
};
$("apply").onclick=()=>{
  const next=preview(); if (!next) return;
  values=next; $("editor").close(); render();
};
$("accountGuide").onclick=()=>$("guide").showModal();
$("privacy").onclick=()=>{
  $("fileStatus").textContent="";
  $("save").disabled=!current;
  $("privacyInfo").showModal();
};
$("save").onclick=()=>{
  if (!current) return;
  const content=JSON.stringify({version:1,example:demo,fields:values},null,2);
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
    demo=saved.example; reset(saved.fields); $("privacyInfo").close();
    if (location.hash==="#market") location.hash="plan";
  } catch {
    $("fileStatus").textContent="Unable to open this file. Use a valid Grove plan saved from this dashboard.";
  }
};
$("printPage").onclick=()=>window.print();
for (const el of document.querySelectorAll(".close")) el.onclick=()=>el.closest("dialog").close();
function route() {
  const market=location.hash==="#market";
  $("plan").hidden=market; $("market").hidden=!market;
  $(market?"navMarket":"navPlan").setAttribute("aria-current","page");
  $(market?"navPlan":"navMarket").removeAttribute("aria-current");
  if (market) openMarket(current, demo);
  window.scrollTo(0,0);
}
window.addEventListener("hashchange",route);
reset(); route();
