#!/usr/bin/env bash
# Generates testcase/data and testcase/expected by running the testcase scripts unchanged.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -m pip install --quiet openpyxl==3.1.5
for ds in A B C; do
  python3 testcase/make_fixtures.py --dataset "$ds" --out "testcase/data/$ds"
  python3 testcase/reference_oracle.py --dataset "$ds" --data "testcase/data/$ds" \
    --config testcase/config --out "testcase/expected/$ds"
done
