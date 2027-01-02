import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {holding,parseHoldings,exportHoldings,analyzeHoldings,parseFunds,fundOverlap,rebalance,paperBook} from "../web/holdings.mjs";

const fixture=name=>readFileSync(new URL("../examples/"+name+".csv",import.meta.url),"utf8");
const rows=parseHoldings(fixture("holdings"));
const portfolio=analyzeHoldings(rows);

test("canonical holdings round trip through CSV, preserving dollars and account groups",()=>{
  assert.deepEqual(parseHoldings(exportHoldings(rows)),rows);
  assert.equal(portfolio.total,2500000);
  assert.equal(portfolio.accounts.size,3);
  assert.deepEqual(portfolio.totals,{Stocks:1500000,Bonds:800000,Cash:200000,Other:0});
  assert.equal(portfolio.duplicates.length,1);
  assert.equal(portfolio.duplicates[0].symbol,"FERN");
  assert.equal(portfolio.duplicates[0].amount,1050000);
  assert.equal(analyzeHoldings([rows[0],rows[0]]).duplicates.length,0);
});

test("broker exports handle quoted records, pseudonymous account numbers and summary rows",()=>{
  const fidelity=parseHoldings("\uFEFF"+fixture("fidelity-style").replaceAll("\n","\r\n"));
  assert.equal(fidelity[0].account,"Main, taxable #1");
  assert.equal(fidelity[0].amount,700000);
  assert.equal(fidelity[0].asset,"Other");
  assert.ok(!exportHoldings(fidelity).includes("DUMMY1"));
  const schwab=parseHoldings(fixture("schwab-style"),"Other broker");
  assert.equal(schwab.length,2);
  assert.equal(schwab[1].asset,"Cash");
  assert.equal(schwab[0].account,"Other broker");
  const raw='Account,Ticker,Quantity,Last Price\n"Roth ""B""",a.b,1.125,100';
  assert.equal(parseHoldings(raw)[0].amount,11250);
  assert.equal(parseHoldings(raw)[0].account,'Roth "B"');
});

test("reject broken rows, negative positions, misplaced commas and missing prices",()=>{
  for (const source of ["","Symbol,Value\nABC,-10","Symbol,Value\nABC,1,500",
      'Symbol,Value\n"ABC,20',"Symbol,Value\nABC,NaN","Symbol,Value\nA,12\nB,--",
      "Ticker,Value\n=FORMULA,1","Symbol,Current Value\nAB,-0.01","Symbol,Value\nAB,1e500"])
    assert.throws(()=>parseHoldings(source));
});

test("explicit USD conversion rounds once per row and rejects currency ambiguity",()=>{
  const raw="Symbol,Value,Currency,USD Rate\nA,100,EUR,1.12345\nB,1.005,USD,1";
  const converted=parseHoldings(raw);
  assert.deepEqual(converted.map(r=>r.amount),[11235,101]);
  assert.deepEqual(parseHoldings(exportHoldings(converted)),converted);
  for (const pair of ["GBP,","EUR,0","USD,1.2","USD,0","????,1"])
    assert.throws(()=>parseHoldings("Symbol,Value,Currency,USD Rate\nA,100,"+pair));
  assert.throws(()=>parseHoldings("Symbol,Market Value USD,Currency,USD Rate\nA,100,EUR,1.5"));
});

test("formula-like account names are inert in spreadsheet exports",()=>{
  for (const account of ["=2+2"," +2","@SUM(1)","-cmd"]) {
    const row=holding({account,symbol:"ABC",value:"1"});
    assert.ok(exportHoldings([row]).split("\r\n")[1].startsWith('"\''));
  }
});

test("constituent overlap gives a lower bound with actual partial coverage",()=>{
  const funds=parseFunds(fixture("constituents"));
  const [pair]=fundOverlap(portfolio.positions,funds);
  assert.equal(pair.shared,0.4);
  assert.ok(Math.abs(pair.coverageA-0.85)<1e-12);
  assert.equal(pair.coverageB,1);
  assert.deepEqual(fundOverlap(portfolio.positions,new Map()),[]);
  for (const body of ["A,A,10","A,B,30\nA,B,25","A,B,101","A,B,-20","A,B,2,5"])
    assert.throws(()=>parseFunds("Fund,Constituent,WeightPct\n"+body));
});

const targets={Stocks:"55",Bonds:"30",Cash:"15",Other:"0"};
test("rebalance with sales meets targets, new money avoids sales and respects gaps",()=>{
  const full=rebalance(portfolio,targets,"1000",false);
  assert.deepEqual(full.map(r=>r.change),[-70000,-20000,190000,0]);
  assert.ok(full.every(r=>!r.remaining));
  const buys=rebalance(portfolio,targets,"1000",true);
  assert.deepEqual(buys.map(r=>r.change),[0,0,100000,0]);
  assert.equal(buys[2].remaining,90000);
  assert.throws(()=>rebalance(portfolio,{...targets,Other:"0.01"},"0"));
  assert.throws(()=>rebalance(portfolio,targets,"-1"));
  assert.ok(rebalance(portfolio,targets,"0").every(r=>!r.change));
});

test("rebalance conserves pennies even with odd amounts and underweight ties",()=>{
  const thirds={Stocks:"33.33",Bonds:"33.33",Cash:"33.34",Other:"0"};
  for (const buyOnly of [true,false]) for (const amount of [1,2,17,1234567]) {
    const result=rebalance(portfolio,thirds,(amount/100).toFixed(2),buyOnly);
    assert.equal(result.reduce((n,r)=>n+r.change,0),amount);
    assert.ok(result.every(r=>r.after>=0 && Number.isInteger(r.change) && (!buyOnly || r.change>=0)));
  }
});

const event=(action,shares,price,fee="0",date="2026-01-03")=>({date,action,symbol:"PINE",shares,price,fee});
const book=(...events)=>({version:"grove-paper-1",name:"Test paper",opening:"1000",start:"2026-01-02",events});
const buy=event("Buy","4","100","2"), mark=event("Mark","","110"), sale=event("Sell","1","120","1");

test("paper cash, manual marks, average basis, fees and event returns reconcile",()=>{
  const file=book(buy,mark,sale);
  const p=paperBook(JSON.parse(JSON.stringify(file)));
  assert.equal(p.cash,71700);
  assert.deepEqual(p.history.map(r=>r.total),[100000,99800,103800,107700]);
  assert.equal(p.realized,1850);
  assert.equal(p.unrealized,5850);
  assert.equal(p.realized+p.unrealized,p.latest.pnl);
  assert.ok(Math.abs(p.latest.change-0.077)<1e-12);
  const closed=paperBook(book(buy,mark,sale,event("Sell","3","120")));
  assert.equal(closed.positions.length,0);
  assert.equal(closed.cash,107700);
  assert.equal(closed.unrealized,0);
  assert.equal(closed.latest.pnl,closed.realized);
});

test("fractional shares, repeated buys and multiple symbols carry prior marks forward",()=>{
  const p=paperBook(book(event("Buy","0.5","20"),event("Buy","1.5","40"),
    {...event("Buy","2","50"),symbol:"MOSS"},event("Sell","1","30")));
  assert.equal(p.realized,-500);
  assert.equal(p.unrealized,-500);
  assert.equal(p.positions[0].units,1000000);
  assert.equal(p.positions[1].price,5000);
  assert.equal(p.latest.total,99000);
});

test("paper files reject margin, shorting, invalid dates, stale order and forged balances",()=>{
  const invalid=[book(mark),book(sale),book(buy,event("Sell","5","1")),book(event("Buy","10","100","0.01")),
    book(event("Buy","1","0")),book(event("Buy","0.0000001","1")),book(event("Buy","1","1","-3")),
    book(event("Sell","1","100","0","2026-02-30")),book(buy,event("Mark","","90","0","2026-01-02")),
    book(buy,event("Mark","","99","1")),book({...buy,symbol:"<script>"}),book({...buy,action:"Order"}),
    {...book(),cash:"9999999"},{...book(),opening:"0"},{...book(),name:{}},null];
  for (const bad of invalid) assert.throws(()=>paperBook(bad));
});
