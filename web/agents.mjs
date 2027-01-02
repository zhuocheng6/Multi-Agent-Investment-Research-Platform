// All provider data is text. Links are checked separately before becoming anchors.
const node = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

function source(item, text) {
  if (item.url) {
    try {
      const url = new URL(item.url);
      if (url.protocol === "https:" && !url.username && !url.password) {
        const link = node("a", "", text + " ↗");
        link.href = url.href;
        link.rel = "noopener noreferrer";
        link.target = "_blank";
        link.title = "Open " + url.hostname;
        return link;
      }
    } catch { /* Show the observation without a link. */ }
  }
  return node("span", "", text);
}

function sentence(finding, evidence) {
  const p = node("p", "finding", finding.text);
  for (const ref of finding.refs) {
    const button = node("button", "cite", ref);
    button.type = "button";
    button.title = "Show " + evidence.get(ref).label;
    button.setAttribute("aria-label", button.title + " (" + ref + ")");
    button.addEventListener("click", () => {
      const row = document.getElementById("evidence-" + ref);
      row?.focus({preventScroll:true});
      row?.scrollIntoView({block:"center"});
    });
    p.append(" ", button);
  }
  return p;
}

function observation(item, news) {
  const row = node("div", "observation");
  row.tabIndex = -1;
  row.id = "evidence-" + item.id;
  const label = node("div", "factLabel");
  label.append(node("span", "evidenceId", item.id),
    news ? source(item, item.label) : node("span", "", item.label));
  const value = node("strong", "", item.display);
  if (item.value != null) value.title = "Raw value " + item.value;
  const origin = node("div", "small");
  origin.append(item.period + " · ", news ? item.basis : source(item, item.basis));
  row.append(label, value, origin);
  return row;
}

function render(root, report) {
  const body = document.createDocumentFragment();
  const facts = new Map(report.sections.flatMap(section => section.evidence.map(item => [item.id, item])));
  const included = new Set(report.summary.items.map(f => f.text));
  const hero = node("div", "brief");
  const identity = node("div");
  identity.append(
    node("span", "kicker", report.demo ? "Synthetic example" : "Research brief"),
    node("h2", "", report.symbol),
    node("p", "", report.name),
    node("small", "", (report.demo ? "Sample date " : "Requested ") + report.as_of.slice(0,16).replace("T", " ") + " UTC")
  );
  const insights = node("div", "insights");
  for (const item of report.summary.items) insights.append(sentence(item, facts));
  if (!included.size) insights.append(node("p", "", "No verified stock findings available. Check the symbol and try again."));
  const mode = {
    rules:"Rule-based summary",
    ollama:"Evidence selected by local Ollama",
    fallback:"Ollama unavailable or invalid response. Showing the rule-based summary."
  };
  insights.append(node("small", "", mode[report.summary.mode] +
    (included.size ? " · Select a reference to see its source." : "")));
  hero.append(identity, insights);
  body.append(hero);
  if (report.warnings.length) body.append(node("p", "warn", report.warnings.join(" ")));

  const grid = node("div", "reports");
  for (const section of report.sections) {
    const card = node("article", "panel " + section.key);
    const head = node("div", "row");
    head.append(node("h2", "", section.title), node("span", "coverage " + section.status,
      {available:"Available", partial:"Partial", unavailable:"Unavailable"}[section.status]));
    card.append(head);
    for (const item of section.evidence) card.append(observation(item, section.key === "news"));
    if (section.warnings.length) card.append(node("p", "warn", section.warnings.join(" ")));
    if (section.key !== "news") {
      for (const finding of section.findings) {
        if (!included.has(finding.text)) card.append(sentence(finding, facts));
      }
    }
    card.append(node("p", "small", section.note));
    grid.append(card);
  }
  body.append(grid);
  root.replaceChildren(body);
}

export function mountAgents(root) {
  root.innerHTML = '<div class="intro"><div><h1>Stock research</h1>' +
    '<p>Review a US stock from five angles and check the evidence behind each finding.</p></div>' +
    '<button type="button" class="border" data-example>View example</button></div>' +
    '<form autocomplete="off"><label for="researchTicker">US stock ticker</label>' +
    '<input id="researchTicker" placeholder="e.g. AAPL" autocapitalize="characters" spellcheck="false" maxlength="6" required>' +
    '<button class="primary">Run research</button>' +
    '<button type="button" class="link" data-save hidden>Save report</button></form>' +
    '<p role="status" aria-live="polite" class="small status"></p><div class="researchBody"></div>' +
    '<details class="notes"><summary>How to read this report</summary>' +
    '<p>The example uses fictional figures and headlines. Running research requests the ticker, VTI and two Treasury symbols from Yahoo Finance through yfinance. No balances, account names or goals are sent.</p>' +
    '<p>Five checks review company metrics, valuation, past risk, rates and headlines. They share data sources, so agreement does not independently confirm a result. Provider data can be stale, revised or incomplete. Compare the linked snapshots with the company’s filings.</p>' +
    '<p>Returns and drawdowns use one year of adjusted daily closes. Volatility is the sample standard deviation of daily returns times the square root of 252. VTI represents the broad US stock market. A basis point is 0.01 percentage point. Earnings yield is the reciprocal of trailing P/E. It does not measure a future return.</p>' +
    '<p>The summary selects up to three cited findings. If configured, a local Ollama model selects from the same findings. It cannot add figures or recommendations. Save report downloads a JSON snapshot with dates, unrounded values and source links.</p></details>';
  const form = root.querySelector("form");
  const input = form.querySelector("input");
  const submit = form.querySelector(".primary");
  const status = root.querySelector(".status");
  const body = root.querySelector(".researchBody");
  const example = root.querySelector("[data-example]");
  const save = root.querySelector("[data-save]");
  let current;
  async function run(demo) {
    const ticker = input.value.trim().toUpperCase();
    if (!demo && !/^(?:[A-Z]{1,5}|[A-Z]{1,3}-[A-Z])$/.test(ticker)) {
      input.setCustomValidity("Enter a US stock symbol such as AAPL or BRK-B.");
      input.reportValidity();
      return;
    }
    input.value = demo ? "" : ticker;
    input.setCustomValidity("");
    current = null;
    save.hidden = true;
    submit.disabled = example.disabled = input.disabled = true;
    body.replaceChildren();
    body.setAttribute("aria-busy", "true");
    status.textContent = demo ? "Loading example…" : "Checking company data, risk, interest rates and news for " + ticker + "…";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const query = demo ? "demo=1" : "symbol=" + encodeURIComponent(ticker);
      const response = await fetch("/api/research?" + query, {cache:"no-store", signal:controller.signal});
      if (!response.ok) throw new Error();
      const report = await response.json();
      if (report.demo !== demo || (!demo && report.symbol !== ticker)) throw new Error();
      render(body, report);
      current = report;
      save.hidden = false;
      status.textContent = demo
        ? "Fictional company, prices and news. Enter a ticker to request Yahoo Finance data."
        : "US stocks · USD · Yahoo Finance via yfinance. Prices may be delayed. Check dates and coverage.";
    } catch {
      status.textContent = "Research unavailable. Check the local server and try again.";
    } finally {
      clearTimeout(timer);
      submit.disabled = example.disabled = input.disabled = false;
      body.removeAttribute("aria-busy");
    }
  }
  input.addEventListener("input", () => input.setCustomValidity(""));
  form.addEventListener("submit", event => { event.preventDefault(); run(false); });
  example.addEventListener("click", () => run(true));
  save.addEventListener("click", () => {
    if (!current) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(current, null, 2)], {type:"application/json"}));
    const link = node("a");
    link.href = url;
    link.download = "grove-research-" + current.symbol + "-" + current.as_of.slice(0,10) + ".local.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return run(true);
}
