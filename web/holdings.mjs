// Personal data stays in this module's closure or in files explicitly saved by the user.
const classes = ["Stocks","Bonds","Cash","Other"];
const usd = n => (n/100).toLocaleString("en-US",{style:"currency",currency:"USD"});
const pct = n => (100*n).toFixed(2)+"%";
const sum = xs => xs.reduce((n,x)=>n+x,0);
const fail = message => { throw new Error(message); };
const html = text => String(text).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&#39;");
function label(raw) {
  const s=String(raw??"").trim();
  if (!s || s.length>80 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)) fail("Use a short, single-line account name.");
  return s;
}
function ticker(raw) {
  const s=String(raw??"").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.\-:/]{0,23}$/.test(s)) fail("Check ticker symbols. Use CASH for uninvested money.");
  return s;
}
function number(raw, name, decimals=6, allowZero=false) {
  const s=String(raw??"").trim().replace(/^\$/,"");
  if (!/^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})(?:\.\d+)?$/.test(s) || (s.split(".")[1]?.length||0)>decimals)
    fail("Check "+name+". Use a positive number with up to "+decimals+" decimal places.");
  const value=Number(s.replaceAll(",",""));
  if (value>1e9 || (!allowZero && value===0)) fail("Check "+name+" and its size.");
  return value;
}
const money = (raw,key,zero=false) => Math.round(number(raw,key,2,zero)*100);
function validateCentAmount(n) {
  if (!Number.isSafeInteger(n) || n<1 || n>1e12) fail("Amount must be at least one cent and at most $10 billion.");
  return n;
}
function category(raw,symbol) {
  const s=String(raw||"").trim();
  if (symbol==="CASH" || /^(?:cash|cash & cash investments|cash and cash equivalents)$/i.test(s)) return "Cash";
  if (/^(stocks?|equity|equities|common stock|us stocks?)$/i.test(s)) return "Stocks";
  if (/^(bonds?|fixed income)$/i.test(s)) return "Bonds";
  return "Other";
}

export function holding({account,symbol,asset,value,currency,fx}) {
  const code=String(currency||"USD").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) fail("Use a three-letter currency code.");
  const rate=code==="USD" && (fx==null || fx==="") ? 1 : number(fx,"USD per unit of "+code,8);
  if (code==="USD" && rate!==1) fail("The USD rate must be 1.");
  if (rate>1e6) fail("Check the currency conversion rate.");
  const local=number(value,"market value",6), id=ticker(symbol);
  // Convert exactly from six decimal places of value and eight of FX into cents.
  const amount=ratioRound(Math.round(local*1e6),Math.round(rate*1e8),1e12);
  return {account:label(account),symbol:id,asset:category(asset,id),value:local,currency:code,fx:rate,
    amount:validateCentAmount(amount)};
}

// Reject malformed quoted fields instead of shifting price columns.
function csvRows(text) {
  if (typeof text!=="string" || text.length>2_000_000) fail("Use a CSV under 2 MB.");
  const rows=[];
  let row=[], field="", quoted=false, closed=false;
  const input=text.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n")+"\n";
  for (let i=0;i<input.length;i++) {
    const c=input[i];
    if (quoted) {
      if (c!=='"') field+=c;
      else if (input[i+1]==='"') { field+='"'; i++; }
      else { quoted=false; closed=true; }
    } else if (c==="," || c==="\n") {
      row.push(field.trim()); field=""; closed=false;
      if (row.length>160 || rows.length>10000) fail("The CSV is too large.");
      if (c==="\n") {
        if (row.some(Boolean)) rows.push(row);
        row=[];
      }
    } else if (c==='"' && !field.trim() && !closed) { field=""; quoted=true; }
    else if (c==='"' || (closed && c.trim())) fail("Malformed CSV quotes.");
    else field+=c;
  }
  if (quoted) fail("Unclosed CSV quote.");
  return rows;
}
const header = row => row.map(s=>s.toLowerCase().replace(/[^a-z0-9]/g,""));
const column = (keys,...names) => names.map(n=>keys.indexOf(n)).find(i=>i>=0);

export function parseHoldings(text, fallback="Imported") {
  const rows=csvRows(text);
  const first=rows.findIndex(row=>header(row).some(k=>k==="symbol" || k==="ticker"));
  if (first<0) fail("The CSV needs a Symbol or Ticker header.");
  const keys=header(rows[first]);
  const idx={
    symbol:column(keys,"symbol","ticker"), account:column(keys,"account","accountname","portfolio"),
    number:column(keys,"accountnumber"), asset:column(keys,"assetclass","asset","securitytype","category"),
    value:column(keys,"marketvalue","currentvalue","mktval","mktvalmarketvalue","mktvalue","value","marketvalueusd"),
    qty:column(keys,"quantity","qty","qtyquantity","shares"), price:column(keys,"price","lastprice","priceprice","unitprice"),
    currency:column(keys,"currency","currencycode","ccy"), fx:column(keys,"usdrate","fx","usdperunit")
  };
  if (idx.value==null && (idx.qty==null || idx.price==null)) fail("Include Market Value or both Quantity and Price.");
  const result=[], aliases=new Map();
  for (let i=first+1;i<rows.length;i++) {
    const row=rows[i], get=k=>row[idx[k]]||"";
    if (/^(account total|total|grand total|positions total)$/i.test(get("symbol"))) continue;
    if (!get("symbol") && /^(account total|total|grand total)$/i.test(row[0])) continue;
    if (row.length===1 && /^(the data|this (report|information)|disclaimer|date downloaded|downloaded|copyright|brokerage services|fidelity brokerage)/i.test(row[0])) continue;
    try {
      if (row.length!==keys.length) fail("The columns do not match the header. Quote values containing commas.");
      if (keys[idx.value]==="marketvalueusd" && get("currency") && get("currency").toUpperCase()!=="USD")
        fail("Market Value USD conflicts with a non-USD currency. Use one currency basis per row.");
      const raw=get("symbol").replace(/\*\*$/,"").trim();
      const isCash=/^(cash & cash investments|cash and cash investments|cash balance|cash)$/i.test(raw);
      const symbol=isCash?"CASH":raw;
      let account=get("account")||fallback;
      if (get("number")) {
        if (!aliases.has(get("number"))) aliases.set(get("number"),aliases.size+1);
        account+=" #"+aliases.get(get("number"));
      }
      const market=get("value");
      const value=market && !/^(-+|n\/a)$/i.test(market) ? market :
        (number(get("qty"),"quantity")*number(get("price"),"price")).toFixed(6);
      result.push(holding({account,symbol,asset:get("asset"),value,currency:get("currency"),fx:get("fx")}));
    } catch (error) { fail("CSV record "+(i+1)+" — "+error.message); }
  }
  if (!result.length || result.length>1000) fail("Include 1 to 1,000 positive long positions.");
  return result;
}
function cell(raw) {
  let value=String(raw);
  if (/^[\s\uFEFF]*[=+@\-＝＋＠－]/.test(value)) value="'"+value;
  return '"'+value.replaceAll('"','""')+'"';
}
export function exportHoldings(rows) {
  return ["Account,Symbol,Asset Class,Market Value,Currency,USD Rate",...rows.map(r=>
    [r.account,r.symbol,r.asset,r.value.toFixed(6),r.currency,r.fx.toFixed(8)].map(cell).join(","))].join("\r\n");
}

export function analyzeHoldings(rows) {
  const totals=Object.fromEntries(classes.map(k=>[k,0])), symbols=new Map(), accounts=new Map();
  for (const r of rows) {
    totals[r.asset]+=r.amount;
    accounts.set(r.account,(accounts.get(r.account)||0)+r.amount);
    if (!symbols.has(r.symbol)) symbols.set(r.symbol,{symbol:r.symbol,amount:0,accounts:new Set()});
    const position=symbols.get(r.symbol);
    position.amount+=r.amount;
    position.accounts.add(r.account);
  }
  const total=sum(Object.values(totals));
  if (!Number.isSafeInteger(total)) fail("Total exceeds the supported range.");
  const positions=[...symbols.values()].sort((a,b)=>b.amount-a.amount);
  return {totals,total,positions,accounts,duplicates:positions.filter(p=>p.accounts.size>1 && p.symbol!=="CASH")};
}

// Each constituent weight is supplied in percentage points. Never normalize incomplete funds.
export function parseFunds(text) {
  const [head,...rows]=csvRows(text), keys=header(head||[]);
  const fund=column(keys,"fund","fundsymbol"), member=column(keys,"constituent","holding","symbol");
  const weight=column(keys,"weight","weightpct","weightpercent");
  if ([fund,member,weight].includes(undefined) || !rows.length) fail("Use Fund,Constituent,WeightPct with positive percentage weights.");
  const funds=new Map();
  for (const row of rows) {
    if (row.length!==keys.length) fail("Constituent columns must match the header.");
    const id=ticker(row[fund]), name=ticker(row[member]);
    if (!funds.has(id)) funds.set(id,{components:new Map(),coverage:0});
    const f=funds.get(id), value=number(row[weight]?.replace(/%$/,""),"weight")/100;
    if (id===name || f.components.has(name)) fail("Remove duplicate or self-referencing constituents.");
    f.components.set(name,value);
    f.coverage+=value;
    if (f.coverage>1+1e-10) fail("Fund weights exceed 100% for "+id+".");
  }
  return funds;
}
export function fundOverlap(positions, funds) {
  const held=positions.filter(p=>funds.has(p.symbol)), pairs=[];
  if (held.length>75) fail("Compare up to 75 held funds per file.");
  for (let i=0;i<held.length;i++) for (const b of held.slice(i+1)) {
    const a=held[i], fa=funds.get(a.symbol), fb=funds.get(b.symbol);
    let shared=0;
    for (const [symbol,weight] of fa.components) shared+=Math.min(weight,fb.components.get(symbol)||0);
    pairs.push({a:a.symbol,b:b.symbol,coverageA:fa.coverage,coverageB:fb.coverage,shared});
  }
  return pairs.sort((a,b)=>b.shared-a.shared);
}

// Largest-remainder apportionment ensures every available cent is assigned exactly once.
function split(total, weights) {
  const denominator=BigInt(sum(weights));
  if (total===0) return weights.map(()=>0);
  const numerators=weights.map(w=>BigInt(total)*BigInt(w));
  const result=numerators.map(n=>Number(n/denominator));
  const order=numerators.map((n,i)=>({i,rest:n%denominator})).sort((a,b)=>Number(b.rest-a.rest));
  for (const row of order.slice(0,total-sum(result))) result[row.i]++;
  return result;
}
export function rebalance(analysis, targets, contribution, buyOnly=true) {
  const weights=classes.map(k=>money(targets[k],"target percentages",true));
  if (sum(weights)!==10000) fail("Target percentages must add up to 100%.");
  const deposit=money(contribution,"new money",true);
  const goal=split(analysis.total+deposit,weights);
  const gaps=goal.map((amount,i)=>amount-analysis.totals[classes[i]]);
  const changes=buyOnly ? split(deposit,gaps.map(n=>Math.max(n,0))) : gaps;
  return classes.map((asset,i)=>({asset,goal:goal[i],change:changes[i],after:analysis.totals[asset]+changes[i],remaining:gaps[i]-changes[i]}));
}

function day(value) {
  if (typeof value!=="string" || !/^\d{4}-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value)
    fail("Enter a valid event date.");
  return value;
}
function today() {
  const d=new Date();
  return new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function ratioRound(amount, part, total) {
  const d=BigInt(total);
  return Number((BigInt(amount)*BigInt(part)+d/2n)/d);
}
function eventValue(units, price) {
  return validateCentAmount(ratioRound(price,units,1_000_000));
}
function validateStrings(item, keys) {
  if (!item || Array.isArray(item) || Object.keys(item).length!==keys.length ||
      keys.some(k=>typeof item[k]!=="string" || item[k].length>80)) fail("Invalid paper ledger fields.");
}

// Recreate balances from the ledger on every import. Never trust saved totals.
export function paperBook(book) {
  if (book?.version!=="grove-paper-1" || !Array.isArray(book.events) || book.events.length>2500 ||
      Object.keys(book).length!==5) fail("Choose a Grove paper portfolio with up to 2,500 events.");
  validateStrings({name:book.name,start:book.start,opening:book.opening},["name","start","opening"]);
  const starting=money(book.opening,"opening cash"), name=label(book.name);
  let previous=day(book.start), cash=starting, realized=0, invested=0;
  const positions=new Map(), history=[];
  const record=(date,action,symbol="",flow=0)=>{
    const total=cash+invested;
    if (!Number.isSafeInteger(total) || total<0) fail("Invalid portfolio value.");
    history.push({date,action,symbol,flow,cash,total,pnl:total-starting,change:total/starting-1});
  };
  record(previous,"Opening","",starting);
  for (const event of book.events) {
    validateStrings(event,["date","action","symbol","shares","price","fee"]);
    const {action,date}=event, symbol=ticker(event.symbol);
    if (day(date)<previous) fail("Events must be dated on or after "+previous+".");
    previous=date;
    if (!["Buy","Sell","Mark"].includes(action)) fail("Choose Buy, Sell or Mark.");
    const price=money(event.price,"price"), fee=money(event.fee,"fee",true);
    const p=positions.get(symbol)||{symbol,units:0,basis:0,amount:0};
    invested-=p.amount;
    let flow=0;
    if (action==="Mark") {
      if (!p.units || fee || event.shares!=="") fail("Mark an open position without a fee or share count.");
    } else {
      const units=Math.round(number(event.shares,"shares")*1_000_000);
      const gross=eventValue(units,price);
      if (action==="Buy") {
        flow=-gross-fee;
        p.units+=units;
        p.basis-=flow;
        if (!Number.isSafeInteger(p.units)) fail("Share count exceeds the supported range.");
      } else {
        if (units>p.units) fail("The paper portfolio does not have that many shares.");
        const cost=ratioRound(p.basis,units,p.units);
        flow=gross-fee;
        realized+=flow-cost;
        p.basis-=cost;
        p.units-=units;
      }
      cash+=flow;
      if (cash<0) fail("Insufficient paper cash, including fees.");
    }
    if (p.units) {
      p.price=price; p.date=date; p.amount=eventValue(p.units,price);
      invested+=p.amount;
      positions.set(symbol,p);
    } else positions.delete(symbol);
    record(date,action,symbol,flow);
  }
  return {name,cash,starting,positions:[...positions.values()],history,realized,
    unrealized:history.at(-1).pnl-realized,latest:history.at(-1)};
}

const demoCSV=`Account,Symbol,Asset Class,Market Value,Currency,USD Rate
Main,FERN,Stocks,7000,USD,1
Main,MOSS,Stocks,4500,USD,1
Retirement,FERN,Stocks,3500,USD,1
Retirement,RILL,Bonds,8000,USD,1
Savings,CASH,Cash,2000,USD,1`;
const demoFunds=`Fund,Constituent,WeightPct
FERN,LEAF,40
FERN,PINE,15
FERN,SEED,30
MOSS,LEAF,25
MOSS,PINE,20
MOSS,ROOT,55`;
const demoBook=()=>({version:"grove-paper-1",name:"Practice account",start:"2025-01-02",opening:"10000",
  events:[["2025-01-03","Buy","40","100"],["2025-02-03","Mark","","95"],
    ["2025-03-03","Sell","10","110"],["2025-04-03","Mark","","115"]]
    .map(([date,action,shares,price])=>({date,action,symbol:"FERN",shares,price,fee:"0"}))});

function download(filename,content,mime) {
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([content],{type:mime}));
  link.download=filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}
const table=(heads,body)=>'<div class="scroll"><table><thead><tr>'+heads.map(h=>'<th scope="col">'+h+'</th>').join("")+
  '</tr></thead><tbody>'+body.map(row=>"<tr>"+row.map(c=>"<td>"+c+"</td>").join("")+"</tr>").join("")+'</tbody></table></div>';
const field=(id,name,value="",type="text")=>'<label>'+name+'<input id="h-'+id+'" type="'+type+'" autocomplete="off" maxlength="80" value="'+html(value)+'"></label>';
const select=(id,name,options)=>'<label>'+name+'<select id="h-'+id+'">'+options.map(o=>'<option>'+o+'</option>').join("")+'</select></label>';
const action=(id,name,kind="border")=>'<button type="button" class="'+kind+'" id="h-'+id+'">'+name+'</button>';
const metric=(name,value)=>'<div><span>'+name+'</span><strong>'+value+'</strong></div>';
const status=id=>'<p class="small h-status" role="status" id="h-'+id+'"></p>';
const upload=(id,kind)=>'<input type="file" hidden id="h-'+id+'" accept=".'+kind+'">';
const decimal=(id,name,value="")=>field(id,name,value).replace('type="text"','type="text" inputmode="decimal"');
function layout() {
  return `<div class="intro"><div><h1>Holdings</h1><p>See your investments across accounts or try a paper portfolio.</p></div>
    <div class="toggle" role="group" aria-label="Portfolio type">
      <button id="h-show" aria-pressed="true">My holdings</button><button id="h-sim" aria-pressed="false">Paper trading</button>
    </div></div>
    <div id="h-live" class="column">
      <section class="panel h-block">
        <div class="row"><h2>Portfolio overview</h2><span id="h-mode" class="badge"></span></div>
        <div class="h-controls">${action("import","Import CSV","primary")}${upload("file","csv")}${action("new","Add holding")}${action("export","Export CSV")}${action("clear","Start empty","link")}${action("demo","Load example","link")}</div>
        <p class="small">Files stay in this tab. Export before reloading. All totals use USD.</p>
        <details><summary>CSV format &amp; import options</summary>
          <p>Use Account, Symbol, Asset Class, Market Value, Currency, USD Rate. Common Fidelity and Schwab columns also work. Check all classes after import, especially funds marked Other. Use unique account nicknames and remove personal identifiers.</p>
          <div class="h-controls">${field("fallback","Account if missing","Imported")}${action("template","Example CSV","link")}</div>
          <label class="h-check"><input type="checkbox" id="h-append"> Add to existing holdings instead of replacing them</label>
          <p class="small">Missing currency means USD. For other currencies, include the number of US dollars per unit of local currency. Use positive, long positions only.</p>
        </details>
        ${status("notice")}
        <form id="h-entry" hidden autocomplete="off"><h3 id="h-entryTitle">New holding</h3>
          <div class="h-controls">${field("account","Account")}${field("symbol","Symbol")}${select("asset","Asset class",classes)}
            ${decimal("value","Local market value")}${field("currency","Currency","USD")}${decimal("fx","USD per unit","1")}</div>
          <div class="h-controls"><button class="primary">Save holding</button>${action("cancel","Cancel","link")}</div>${status("formError")}
        </form>
        <div id="h-summary"></div>
      </section>
      <div class="h-grid">
        <section class="panel h-block">
          <h2>Allocation &amp; rebalancing</h2><div id="h-allocation"></div>
          <h3>Set your target percentages</h3>
          <div class="h-targets">${classes.map(k=>decimal("target"+k,k+" %")).join("")}</div>
          <div class="h-controls">${decimal("deposit","New money (USD)","0")}
            <label class="h-check"><input id="h-only" type="checkbox" checked> New money only</label></div>
          <div id="h-rebalance" aria-live="polite"></div>
          <p class="small">New money fills underweights in proportion to each dollar gap. Turn it off to model sales too. Review taxes, trading costs and account restrictions before acting.</p>
        </section>
        <section class="panel h-block">
          <h2>Concentration &amp; overlap</h2><div id="h-concentration"></div>
          <div class="h-controls">${decimal("threshold","Review tickers above (%)")}</div>
          <p class="small" id="h-flags" role="status"></p>
          <h3>Inside your funds</h3>
          <div class="h-controls">${action("funds","Import constituents")}${upload("fundfile","csv")}${action("fundtemplate","Example CSV","link")}${action("forget","Clear","link")}</div>
          <p class="small">Use Fund, Constituent, WeightPct. Supply weights from the same date. Shared weight sums the smaller percentage in each common constituent. Incomplete coverage gives a lower bound.</p>
          ${status("fundMessage")}<div id="h-overlap"></div>
        </section>
      </div>
      <section class="panel"><h2>Positions by account</h2><div id="h-rows"></div></section>
    </div>
    <div id="h-paper" class="column" hidden>
      <section class="panel h-block">
        <div class="row"><h2 id="h-bookTitle"></h2><span class="badge" id="h-bookBadge"></span></div>
        <div class="h-controls">${action("create","New portfolio","primary")}${action("saveBook","Save paper file")}${action("loadBook","Open paper file")}${upload("bookFile","json")}${action("demoBook","Load example","link")}</div>
        <p class="small">Simulated trades only. Nothing moves in a brokerage. Save a local file for each portfolio to pick up later.</p>
        <form id="h-opening" hidden autocomplete="off"><div class="h-controls">
          ${field("name","Portfolio name","Practice")}${field("start","Start date",today(),"date")}${decimal("openingCash","Opening USD","10000")}
          <button class="primary">Create</button>${action("closeOpen","Cancel","link")}
        </div></form>
        ${status("bookMessage")}<div id="h-bookStats"></div>
      </section>
      <section class="panel h-block"><h2>Record a paper event</h2>
        <form id="h-trade" autocomplete="off"><div class="h-controls">
          ${field("day","Date",today(),"date")}${select("action","Action",["Buy","Sell","Mark"])}
          ${field("security","Symbol")}${decimal("shares","Shares")}${decimal("price","USD price")}${decimal("fee","USD fee","0")}
        </div><div class="h-controls"><button class="primary">Record event</button>${action("undo","Undo last event","link")}</div></form>
        ${status("tradeMessage")}<p class="small">Enter a manual execution price, or choose Mark to update the price of an open position without trading. Trades also update that symbol’s price. Other prices carry forward.</p>
        <div id="h-openPositions"></div>
      </section>
      <section class="panel h-block"><h2>Performance over time</h2>
        <p class="small">Account value after each event, including cash. Return is cumulative from opening cash. Fees are included. Average cost, manual marks, no taxes or automatic dividends.</p>
        <div id="h-timeline"></div>
      </section>
    </div>`;
}

export function mountHoldings(root) {
  const $=id=>root.querySelector("#h-"+id);
  root.innerHTML=layout();
  let rows=[], funds=new Map(), analysis, editing=-1, example=false, book, paperDemo=false, paperDirty=false;
  function message(id,text="",warning=false) {
    $(id).textContent=text;
    $(id).classList.toggle("warn",warning);
  }
  function fileInput(button,input,messageId,apply) {
    $(button).onclick=()=>{ $(input).value=""; $(input).click(); };
    $(input).onchange=async()=>{
      const file=$(input).files[0];
      if (!file) return;
      try {
        if (file.size>2_000_000) fail("Select a file under 2 MB.");
        const text=await file.text();
        apply(text);
      } catch(error) { message(messageId,error.message,true); }
    };
  }
  function switchView(sim) {
    $("live").hidden=sim;
    $("paper").hidden=!sim;
    $("sim").setAttribute("aria-pressed",sim);
    $("show").setAttribute("aria-pressed",!sim);
  }
  $("show").onclick=()=>switchView(false);
  $("sim").onclick=()=>switchView(true);

  function renderTargets() {
    const targets=Object.fromEntries(classes.map(k=>[k,$("target"+k).value]));
    const dest=$("rebalance");
    try {
      if (Object.values(targets).some(v=>!v.trim())) fail("Enter four percentages adding up to 100. Use 0 for any excluded class.");
      const result=rebalance(analysis,targets,$("deposit").value,$("only").checked);
      const moves=result.map(r=>{
        const action=r.asset==="Cash" ? (r.change>0?"Reserve":"Use") : (r.change>0?"Buy":"Sell");
        return [r.asset,r.change===0?"—":action+" "+usd(Math.abs(r.change)),usd(r.after),
          (r.remaining>0?"+":"")+usd(r.remaining)];
      });
      dest.innerHTML=table(["Asset","Action","After","Gap"],moves)+
        '<p class="small">Gap is the target minus the resulting value. Positive amounts remain under target. Transactions are hypothetical.</p>';
    } catch(error) { dest.textContent=error.message; }
  }
  for (const id of [...classes.map(k=>"target"+k),"deposit","only"]) $(id).oninput=renderTargets;

  function renderFunds() {
    $("forget").hidden=!funds.size;
    if (!funds.size) {
      $("overlap").innerHTML='<p class="small">Upload two or more held funds to measure overlap.</p>';
      return;
    }
    const pairs=fundOverlap(analysis.positions,funds);
    $("overlap").innerHTML=pairs.length ?
      table(["Held funds","Coverage A / B","Shared"],pairs.map(p=>[html(p.a)+" / "+html(p.b),pct(p.coverageA)+" / "+pct(p.coverageB),pct(p.shared)])) :
      '<p class="small">Fewer than two held symbols match the supplied funds.</p>';
  }
  function checkWeights() {
    const raw=$("threshold").value.trim();
    if (!raw) return message("flags","Optional. Enter your own review threshold for non-cash tickers.");
    try {
      const threshold=number(raw,"threshold",2,true);
      if (threshold>100) fail("Choose a percentage from 0 to 100.");
      const flags=analysis.positions.filter(r=>r.symbol!=="CASH" && r.amount*100>threshold*analysis.total);
      message("flags",flags.length?"Above your threshold — "+flags.map(r=>r.symbol+" "+pct(r.amount/analysis.total)).join(", "):
        "No non-cash ticker exceeds this threshold.",flags.length>0);
    } catch(error) { message("flags",error.message,true); }
  }
  $("threshold").oninput=checkWeights;
  function renderPositions() {
    analysis=analyzeHoldings(rows);
    const {total,totals,positions,duplicates,accounts}=analysis;
    $("mode").textContent=example?"Fictional example":"Local inputs";
    $("export").disabled=!rows.length;
    $("summary").innerHTML='<div class="h-metrics">'+metric("Portfolio value",usd(total))+metric("Accounts",accounts.size)+
      metric("Distinct symbols",positions.length)+metric("Repeated tickers",duplicates.length)+'</div>'+
      (totals.Other?'<p class="small">Review the '+usd(totals.Other)+' in Other before modeling. Edit a position below to change its asset class.</p>':"");
    $("allocation").innerHTML=classes.map((asset,i)=>{
      const weight=total?totals[asset]/total:0;
      return '<div class="h-share"><span>'+asset+'</span><span class="h-bar"><i style="width:'+weight*100+'%;background:'+["#196b58","#a488ce","#e2ae50","#6a92b4"][i]+'"></i></span><b>'+pct(weight)+'</b><span>'+usd(totals[asset])+'</span></div>';
    }).join("");
    const largest=positions.find(p=>p.symbol!=="CASH");
    $("concentration").innerHTML=(largest ?
      '<p><strong>'+html(largest.symbol)+'</strong> is the largest non-cash ticker at <b>'+pct(largest.amount/total)+'</b>. The three largest non-cash tickers together make up '+pct(sum(positions.filter(p=>p.symbol!=="CASH").slice(0,3).map(p=>p.amount))/total)+'.</p>'+
      '<p class="small">Review large weights against your intended mix. One fund may hold many issuers.</p>':'<p>Add a non-cash position to inspect concentration.</p>')+
      (duplicates.length ? table(["Ticker","Accounts","Combined","Weight"],duplicates.map(p=>[html(p.symbol),html([...p.accounts].join(", ")),usd(p.amount),pct(p.amount/total)])):
        '<p class="small">No identical non-cash ticker spans multiple accounts.</p>');
    $("rows").innerHTML=rows.length?table(["Account","Symbol","Asset class","Local value","USD value","Weight","Edit"],
      rows.map((r,i)=>[html(r.account),html(r.symbol),r.asset,r.value.toLocaleString("en-US",{maximumFractionDigits:6})+" "+r.currency,
        usd(r.amount),pct(r.amount/total),'<button class="link" data-edit="'+i+'" aria-label="Edit '+html(r.symbol)+' in '+html(r.account)+'">Edit</button> <button class="link" data-remove="'+i+'" aria-label="Remove '+html(r.symbol)+' in '+html(r.account)+'">Remove</button>']))+
      table(["Account total","USD","Weight"],[...accounts].map(([name,value])=>[html(name),usd(value),pct(value/total)])):
      '<p class="small">Import positions or add a holding to get started.</p>';
    checkWeights();
    renderTargets();
    renderFunds();
  }
  function resetRows(next, demo=false) {
    rows=next; example=demo; funds=demo?parseFunds(demoFunds):new Map();
    $("entry").hidden=true; $("entry").reset(); editing=-1; $("append").checked=false;
    $("threshold").value=demo?"20":"";
    $("fallback").value="Imported";
    $("only").checked=true; $("deposit").value=demo?"1000":"0";
    classes.forEach((k,i)=>$("target"+k).value=demo?[55,30,15,0][i]:"");
    message("notice"); message("fundMessage",demo?"Illustrative weights for fictional funds.":"");
    renderPositions();
  }
  const replaceRows=()=>!rows.length || example || confirm("Replace these positions and clear the targets? Export first to keep a copy.");
  $("clear").onclick=()=>{ if (replaceRows()) resetRows([]); };
  $("demo").onclick=()=>{ if (replaceRows()) resetRows(parseHoldings(demoCSV),true); };
  $("export").onclick=()=>download("positions.csv",exportHoldings(rows),"text/csv");
  $("template").onclick=()=>download("example-holdings.csv",demoCSV,"text/csv");
  $("fundtemplate").onclick=()=>download("example-funds.csv",demoFunds,"text/csv");
  fileInput("import","file","notice",text=>{
    const imported=parseHoldings(text,$("fallback").value);
    if ($("append").checked && !example) {
      if (rows.length+imported.length>1000) fail("Use at most 1,000 positions.");
      if (!confirm("Append these rows? Existing positions will count again if repeated.")) return;
      resetRows([...rows,...imported]);
    } else if (replaceRows()) resetRows(imported);
    else return;
    message("notice",imported.length+" positions imported. Review the account names and asset classes below.");
  });
  fileInput("funds","fundfile","fundMessage",text=>{
    const next=parseFunds(text);
    fundOverlap(analysis.positions,next);
    funds=next; renderFunds();
    message("fundMessage",next.size+" fund compositions supplied. No live holdings lookup.");
  });
  $("forget").onclick=()=>{ funds.clear(); message("fundMessage"); renderFunds(); };

  const fields=["account","symbol","asset","value","currency","fx"];
  function editor(index) {
    editing=index;
    const selected=rows[index]||{account:"",symbol:"",asset:"Stocks",value:"",currency:"USD",fx:"1"};
    for (const id of fields) $(id).value=selected[id];
    $("entryTitle").textContent=editing>=0?"Edit holding":example?"Add holding and replace example":"Add holding";
    $("entry").hidden=false; message("formError");
    $("account").focus();
  }
  $("new").onclick=()=>editor(-1);
  $("cancel").onclick=()=>{ $("entry").hidden=true; editing=-1; };
  $("currency").oninput=()=>{ $("fx").value=$("currency").value.trim().toUpperCase()==="USD"?"1":""; };
  $("entry").onsubmit=e=>{
    e.preventDefault();
    try {
      const row=holding(Object.fromEntries(fields.map(k=>[k,$(k).value])));
      if (example && editing===-1) resetRows([row]);
      else {
        if (editing===-1 && rows.length>=1000) fail("Use at most 1,000 positions.");
        const next=[...rows]; next[editing<0?rows.length:editing]=row;
        fundOverlap(analyzeHoldings(next).positions,funds);
        rows=next; $("entry").hidden=true;
        if (example) {
          example=false; funds.clear(); message("fundMessage");
          classes.forEach(k=>$("target"+k).value="");
          $("deposit").value="0";
          message("notice","Example edited. Other fictional rows remain until removed.");
          renderPositions(); return;
        }
        renderPositions();
      }
      message("notice","Position saved in this tab.");
    } catch(error) { message("formError",error.message,true); }
  };
  $("rows").onclick=e=>{
    const {edit,remove}=e.target.dataset;
    if (edit!=null) { editor(Number(edit)); return; }
    if (remove==null || !confirm("Remove this position from this tab?")) return;
    rows.splice(Number(remove),1); $("entry").hidden=true; renderPositions();
  };

  function renderBook() {
    const {name,cash,positions,history,realized,unrealized,latest}=paperBook(book);
    $("bookTitle").textContent=name;
    $("bookBadge").textContent=paperDemo?"Fictional example":"Paper only";
    $("bookStats").innerHTML='<div class="h-metrics">'+metric("Account value",usd(latest.total))+metric("Cash",usd(cash))+
      metric("Total P&L",usd(latest.pnl))+metric("Return",pct(latest.change))+'</div>'+
      '<p class="small">Realized '+usd(realized)+' · Unrealized '+usd(unrealized)+' · Last event '+latest.date+'</p>';
    $("openPositions").innerHTML=positions.length ? table(["Symbol","Shares","Average cost","Price","Price date","Value","Unrealized P&L"],
      positions.map(p=>[html(p.symbol),p.units/1e6,usd(p.basis*1e6/p.units),usd(p.price),p.date,usd(p.amount),usd(p.amount-p.basis)])):
      '<p class="small">There are no open positions.</p>';
    $("undo").disabled=!book.events.length;
    const peak=Math.max(...history.map(r=>r.total));
    $("timeline").innerHTML=table(["Date","Event","Shares","Price","Fee","Cash flow","Cash","Value","P&L","Return"],history.map((r,i)=>{
      const event=book.events[i-1];
      return [r.date,r.action+" "+html(r.symbol),event?.shares?html(event.shares):"—",event?usd(money(event.price,"price")):"—",
        event?usd(money(event.fee,"fee",true)):"—",usd(r.flow),usd(r.cash),
        usd(r.total)+'<span class="h-bar"><i style="width:'+100*r.total/peak+'%"></i></span>',usd(r.pnl),pct(r.change)];
    }).reverse());
    $("day").min=latest.date;
    $("day").value=today()>latest.date?today():latest.date;
  }
  function clearTrade() {
    $("trade").reset();
    $("shares").disabled=$("fee").disabled=false;
    $("tradeMessage").textContent="";
  }
  function setBook(next,demo=false) {
    paperBook(next);
    book=next; paperDemo=demo; paperDirty=false;
    $("opening").hidden=true; clearTrade(); message("bookMessage"); renderBook();
  }
  const replaceBook=()=>!paperDirty || confirm("Replace the current paper portfolio? Save a copy first to keep it.");
  $("create").onclick=()=>{ $("opening").hidden=false; $("name").focus(); };
  $("closeOpen").onclick=()=>{ $("opening").hidden=true; };
  $("opening").onsubmit=e=>{
    e.preventDefault();
    try {
      const next={version:"grove-paper-1",name:$("name").value,start:$("start").value,opening:$("openingCash").value,events:[]};
      paperBook(next);
      if (replaceBook()) setBook(next);
    } catch(error) { message("bookMessage",error.message,true); }
  };
  $("saveBook").onclick=()=>download("grove-paper.local.json",JSON.stringify(book,null,2),"application/json");
  $("demoBook").onclick=()=>{ if (replaceBook()) setBook(demoBook(),true); };
  fileInput("loadBook","bookFile","bookMessage",text=>{
    let next;
    try { next=JSON.parse(text); } catch { fail("Choose a valid paper portfolio JSON file."); }
    paperBook(next);
    if (replaceBook()) setBook(next);
  });
  $("action").onchange=()=>{
    const mark=$("action").value==="Mark";
    $("shares").disabled=$("fee").disabled=mark;
    if (mark) { $("shares").value=""; $("fee").value="0"; }
  };
  $("trade").onsubmit=e=>{
    e.preventDefault();
    try {
      const event={date:$("day").value,action:$("action").value,symbol:ticker($("security").value),
        shares:$("shares").value,price:$("price").value,fee:$("fee").value};
      const next={...book,events:[...book.events,event]};
      paperBook(next);
      book=next; paperDirty=true; clearTrade(); renderBook();
      message("tradeMessage","Paper event recorded. Save the file to keep changes.");
    } catch(error) { message("tradeMessage",error.message,true); }
  };
  $("undo").onclick=()=>{
    if (!book.events.length || !confirm("Remove the most recent paper event?")) return;
    book.events.pop(); paperDirty=true; renderBook(); message("tradeMessage","Last event removed.");
  };
  resetRows(parseHoldings(demoCSV),true);
  setBook(demoBook(),true);
}
