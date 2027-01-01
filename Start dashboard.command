#!/bin/zsh
set -eu
cd "${0:A:h}"
if [[ ! -x .venv/bin/python ]]; then
  for version in python3.13 python3.12 python3.14 python3.11 python3; do
    if command -v "$version" >/dev/null && "$version" -c 'import sys; sys.exit(sys.version_info < (3,11))'; then
      "$version" -m venv .venv
      break
    fi
  done
fi
if [[ ! -x .venv/bin/python ]]; then
  echo "Please install Python 3.13, then open this launcher again."
  exit 1
fi
if ! .venv/bin/python -c 'import yfinance; assert yfinance.__version__ == "1.9.0"' 2>/dev/null; then
  echo "Setting up market data in the project’s private Python environment…"
  .venv/bin/python -m pip install -r requirements.txt || echo "Market data setup failed. Starting offline."
fi
exec .venv/bin/python app.py --open
