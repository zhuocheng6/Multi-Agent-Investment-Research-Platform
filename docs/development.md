# Working on Grove

Grove is a local Python HTTP server and a browser application written in JavaScript modules. The budget model does not depend on a network connection or a brokerage.

| Module | Responsibility |
| --- | --- |
| [app.py](../app.py) | CLI, localhost binding, static asset allowlist and read-only market and research routes |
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

The read-only route `GET /api/market?symbol=VTI` accepts optional `refresh=1` and `currency=EUR` parameters. See [supported markets](methodology.md). `GET /api/research?symbol=AAPL` runs five evidence checks. Use `?demo=1` in place of the symbol for deterministic offline data. Keep source-specific behavior in the adapter. Supply positive finite close and adjusted-close values in ascending trading-date order. Report insufficient history explicitly. Never replace a failed request with synthetic prices in the live view.

When adding static assets, update both the server allowlist and the Python package data. Test an installed copy from outside the repository. See [CONTRIBUTING.md](../CONTRIBUTING.md) for local test commands.

## Workspaces

- [Portfolio](../web/holdings.mjs) reads bounded CSV files, computes allocation and overlap, and replays a local paper ledger. Use the [fictional fixtures](../examples) for import tests.
- [Research](../research/agents.py) produces the observations and references rendered by the [report view](../web/agents.mjs). All computed claims must resolve to evidence, including when local model selection fails.
- [Simulations](../web/simulate.mjs) keeps calculations independent of the DOM. Test with seeded histories, exact dates, costs and cash conservation.
- Loaded tabs keep separate state in memory. Use fictional values, avoid logging query strings or amounts, and keep imports and exports under user control.

## Build and release

CI builds on macOS 15 (Apple silicon), Windows x64 and Linux x64. Use a clean Python 3.13 virtual environment on each target OS. Run `python -m pip install -r requirements-desktop.txt`, then `python tools/build_desktop.py`. PyInstaller bundles the launcher, dependencies, license notices and web assets. The builder runs the frozen program offline against a temporary local server before archiving it in `release-files/`. Only the desktop launcher enables the same-origin **Quit Grove** request. Closing a browser tab alone leaves the server running.

Build the wheel with `python -m pip wheel . --no-deps --wheel-dir release-files`. Test Compose with `docker compose up --build --wait` and `docker compose down`. The container binds internally on all interfaces. Keep the host mapping on 127.0.0.1 and do not connect untrusted containers to its network.

To publish a new version, update the version in pyproject.toml, README links and [release notes](release.md). Review the PR checks and merge with a commit title starting with the literal prefix `[release] ` on main. CI rebuilds the wheel and desktop archives and checks Docker. Only a successful main run with that prefix can use the write-enabled release job. It generates SHA256SUMS.txt and creates a new tag and GitHub release for the tested commit. Regular merges and PRs do not publish.
