#!/usr/bin/env bash
# Run from the checkout. No deployment, credentials or background daemons.
set -euo pipefail
cd "$(dirname "$0")/../../.."
export SW=.swubase/swubot
export PYTHONDONTWRITEBYTECODE=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
export TMPDIR="$PWD/$SW/tmp" PIP_CACHE_DIR="$PWD/$SW/pip"
mkdir -p "$TMPDIR"
python="$SW/venv/bin/python"
base=play/bot/training
job=${1:-}
shift || true
case "$job" in
  setup)
    python3 -m venv "$SW/venv"
    "$python" -m pip install 'torch==2.8.0' "$@"
    "$python" -m pip install -r "$base/requirements.txt"
    bun install --frozen-lockfile --ignore-scripts
    ;;
  corpus|bench|search-bench) exec bun --no-env-file "play/bot/nn/$job.ts" "$@" ;;
  generate|actor|arena) exec bun --no-env-file "$base/$job.ts" "$@" ;;
  anchor-check)
    exec bun --no-env-file "$base/arena.ts" "$@" --a-only --search-only \
      --learned-openings --prior-source neural --alphas 0.5,0.75,1.0
    ;;
  serve|train|export|validate|calibrate|text|audit|iterate) exec "$python" "$base/$job.py" "$@" ;;
  check)
    "$python" "$base/test_model.py"
    "$python" "$base/test_shards.py"
    "$python" "$base/test_calibration.py"
    "$python" "$base/test_serve.py"
    "$python" "$base/test_iteration.py"
    bun --no-env-file test play/testing/bot-{encode,features,neural,trajectory,paired,generator,reservations,expert,arena-options}.test.ts
    ;;
  *) echo "Use setup, check, generate, audit, text, corpus, train, calibrate, export, bench, serve, actor, validate, arena, anchor-check or iterate" >&2; exit 2 ;;
esac
