# Contributing to Grove

Use [the README](README.md) to run Grove locally. Start with a focused change on a branch. For a larger feature, open an issue describing the planning problem and an example using fictional amounts.

## Check your changes

Run both suites from the repository root with Python 3.11 or 3.13 and Node.js 22. They use synthetic data and require no market feed.

```sh
python -m unittest discover -s tests
node --test tests/*.test.mjs
```

For packaging changes, run `python -m pip install .` in a fresh virtual environment and check `grove-planner --help` from outside the checkout.

## Open a pull request

- Explain what changes for the user and how you verified it. For a calculation change, include a worked example, a regression test and any assumptions that affect the result.
- Keep financial inputs in the browser. Use invented balances and mock market responses in tests. Review your diff and screenshots for personal information, saved plans, cookies and notebook output.
- Document changes to formulas, local storage or external requests. Link the primary source for any updated account rules.

Report sensitive issues using [the security policy](SECURITY.md).
