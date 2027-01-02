// Presets describe account roles and provider-specific terms. User files carry
// identifiers and display names only. They cannot supply rules, markup or colors.
const wealthfront = [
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

const general = [
  {id:"cash", label:"Cash & savings", color:"#106958", note:"Available cash and any unallocated money. Exclude cash already counted as an outside reserve."},
  {id:"managed", label:"Core portfolio", color:"#66b9a4", note:"The stock or mixed holdings that receive your chosen share of the remaining deposit."},
  {id:"bonds", label:"Bond funds", color:"#e2ac54", note:"The bond-only part of the split. Its market value can fall."},
];

export const presets = {
  general: {label:"Any provider", accounts:general},
  retirement: {
    label:"US retirement",
    accounts:[...general, ...wealthfront.filter(a=>["roth","traditional","sep"].includes(a.id))],
  },
  wealthfront: {
    label:"Wealthfront", accounts:wealthfront,
    opening:{sp:5000,nasdaq:5000,managed:500,bonds:500,ladder:500,college:500},
    additional:{managed:100,bonds:100,ladder:100},
  },
};

export const currencies=["USD","EUR","GBP","CAD","AUD","JPY","HKD","INR"];
export const defaultSetup = {preset:"general", labels:{}, extra:[]};
export const legacySetup = {preset:"wealthfront", labels:{}, extra:[]};
export const maxExtras = 20;
const palette = ["#8d83ce","#5281b6","#c07657","#bc8ab1","#91ad53","#697ea1","#47949d","#cf8282","#91826c"];

// Three fixed roles feed the reserve and split calculators. Extra accounts have
// their own balance and fixed deposit. Their IDs are derived from their position.
export function accountsFor(setup=defaultSetup) {
  if (!setup || typeof setup.preset!=="string" || !Object.hasOwn(presets,setup.preset) ||
      !setup.labels || typeof setup.labels!=="object" || Array.isArray(setup.labels) ||
      Object.keys(setup.labels).some(id=>!general.some(a=>a.id===id)) ||
      !Array.isArray(setup.extra) || setup.extra.length>maxExtras)
    throw new Error("Invalid account setup.");
  if (setup.currency!==undefined && (!currencies.includes(setup.currency) ||
      (setup.preset!=="general" && setup.currency!=="USD")))
    throw new Error("Unsupported currency for this template.");
  const list=presets[setup.preset].accounts.map(a=>({
    ...a, label:Object.hasOwn(setup.labels,a.id)?setup.labels[a.id]:a.label
  }));
  setup.extra.forEach((label,i)=>list.push({
    id:"extra"+i,label,color:palette[i%palette.length],
    note:"An additional account with a fixed deposit. Check any account-specific rules separately."
  }));
  const seen=new Set();
  for (const a of list) {
    if (typeof a.label!=="string" || !a.label.trim() || a.label.length>36 ||
        /[<>\u0000-\u001F\u007F]/u.test(a.label))
      throw new Error("Give each account a name of up to 36 characters without angle brackets.");
    a.label=a.label.trim();
    const normalized=a.label.toLowerCase();
    if (seen.has(normalized)) throw new Error("Use different names for each account.");
    seen.add(normalized);
  }
  return list;
}

export function amountKeys(accounts) {
  const keys=["cash","newMoney","expenses","outside","upcoming","debt"];
  if (accounts.some(a=>a.id==="roth")) keys.push("iraRoom");
  return [...keys, ...accounts.slice(1).map(a=>a.id), ...accounts.slice(3).map(a=>"add_"+a.id)];
}

export function blankFor(setup=defaultSetup) {
  const amounts=amountKeys(accountsFor(setup));
  return Object.fromEntries([
    ...amounts.map(id=>[id,"0"]), ["months","6"], ["investPct","0"], ["managedPct","100"]
  ]);
}

export function scenarioFor(preset, demo) {
  const setup={preset, labels:{}, extra:[]};
  if (demo && preset==="general") setup.extra.push("Second brokerage");
  const fields=blankFor(setup);
  if (demo) Object.assign(fields, {
    cash:"32000",newMoney:"18000",expenses:"3000",upcoming:"7000",investPct:"100",
    managedPct:"75",managed:"10000",bonds:"2000",
    ...(preset==="general" ? {extra0:"8000",add_extra0:"5000"} :
      {roth:"8000",add_roth:"5000",iraRoom:"5000"})
  });
  return {setup,fields};
}
