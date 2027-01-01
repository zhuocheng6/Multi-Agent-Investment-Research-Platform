# Working on Grove

Grove is a loopback-only Python HTTP server and a browser application written in JavaScript modules. The budget model does not depend on a network connection or a brokerage.

| Module | Responsibility |
| --- | --- |
| [app.py](../app.py) | CLI, localhost binding, static asset allowlist and read-only market route |
| [web/presets.mjs](../web/presets.mjs) | Account templates, provider minimums, display names and initial scenarios |
| [web/plan.mjs](../web/plan.mjs) | Cent arithmetic, cash needs, allocation, target splits, versioned plan files and replay |
| [web/app.mjs](../web/app.mjs) | Planner inputs, staged account edits, print and file operations |
| [web/market.mjs](../web/market.mjs) and [chart.mjs](../web/chart.mjs) | Deposit scenarios, market table and accessible chart |
| [research/market.py](../research/market.py) | Symbol validation, quote metadata, freshness, bounded cache and provider adapter |
| [research/metrics.py](../research/metrics.py) | Daily history validation, adjusted returns, volatility, drawdown and indicators |

## Add an account template

1. Add a stable key to the preset registry and a matching choice in the account template selector. Keep the first three roles in order — `cash`, `managed` (core) and `bonds`. Later rows receive fixed deposits. Use stable IDs that cannot collide with fields or generated `extraN` IDs.
2. Put provider-specific minimums on that preset. Include an authoritative reference with the change. Do not assume that a custom account name identifies an IRA or implies eligibility.
3. Verify a blank scenario, a fully funded example, a shortfall, an invalid deposit and a saved-file round trip. If the stored keys change, add a migration. Existing version 1 files always represent Wealthfront.
4. Check that labels render as text and no financial input is included in a network request. Use fictional values in fixtures and screenshots.

## Change market data

The only data route is `GET /api/market?symbol=VTI`. Optional `refresh=1` asks for a new snapshot. The route accepts one US ticker and uses VTI for comparisons. Keep source-specific behavior in the adapter. Supply positive finite close and adjusted-close values in ascending trading-date order. Report insufficient history explicitly. Never replace a failed request with synthetic prices in the live view.

When adding static assets, update both the server allowlist and the Python package data. Test an installed copy from outside the repository. See [CONTRIBUTING.md](../CONTRIBUTING.md) for local test commands.
