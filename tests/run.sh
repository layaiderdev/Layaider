#!/usr/bin/env bash
# Layaider — full on-device test runner ("test service").
#
# One command to validate a build end to end. Designed to run on the phone Debian
# install (the source of truth), but works on any host with the runtime. Checks,
# in order: environment/tools, Python syntax, backend import smoke, JS syntax, and
# the guardrail unit suite. Prints a clear PASS/FAIL banner, exits non-zero on any
# failure, and writes a log under tests/results/ (gitignored).
#
# Run it via the alias (recommended — see internal/DEV_ENVIRONMENTS.md):
#   laytest
# or directly:
#   bash tests/run.sh
#
# Exit code: 0 = all checks passed, 1 = a check failed, 2 = setup error.
set -u

# --- locate the repo root (this script lives in tests/) ---------------------
ROOT="$(cd "$(dirname "$0")/.." && pwd)" || { echo "cannot resolve repo root"; exit 2; }
cd "$ROOT" || { echo "cannot cd to $ROOT"; exit 2; }

# --- colours (only when attached to a terminal) -----------------------------
if [ -t 1 ]; then
  B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; D=$'\033[2m'; Z=$'\033[0m'
else
  B=''; G=''; R=''; Y=''; D=''; Z=''
fi

# --- results log (gitignored: tests/results/) -------------------------------
RESULTS="$ROOT/tests/results"
mkdir -p "$RESULTS" 2>/dev/null || true
STAMP="$(date '+%Y-%m-%d %H:%M:%S')"
LOG="$RESULTS/last-run.log"
: > "$LOG" 2>/dev/null || LOG=/dev/null
note() { printf '%s\n' "$*" >> "$LOG" 2>/dev/null || true; }

PASS=0; FAIL=0; SKIP=0
hdr()  { printf '\n%s== %s ==%s\n' "$B" "$1" "$Z"; note ""; note "== $1 =="; }
ok()   { printf '  %s[ok]%s   %s\n' "$G" "$Z" "$1"; note "[ok]   $1"; PASS=$((PASS+1)); }
bad()  { printf '  %s[FAIL]%s %s\n' "$R" "$Z" "$1"; note "[FAIL] $1"; FAIL=$((FAIL+1)); }
skip() { printf '  %s[skip]%s %s\n' "$Y" "$Z" "$1"; note "[skip] $1"; SKIP=$((SKIP+1)); }
have() { command -v "$1" >/dev/null 2>&1; }

printf '%sLayaider test runner%s  %s%s%s\n' "$B" "$Z" "$D" "$ROOT" "$Z"
printf '%s%s%s\n' "$D" "$STAMP" "$Z"
note "Layaider test runner — $ROOT — $STAMP"

# --- 1. environment ---------------------------------------------------------
hdr "Environment"
for t in python3 git tmux node; do
  if have "$t"; then
    case "$t" in
      tmux) ver="$(tmux -V 2>&1 | head -1)";;        # tmux uses -V, not --version
      *)    ver="$("$t" --version 2>&1 | head -1)";;
    esac
    ok "$t — $ver"
  elif [ "$t" = python3 ]; then
    bad "$t — MISSING (required to run Layaider)"
  else
    skip "$t — not installed (its dependent tests will skip)"
  fi
done

# --- 2. python syntax -------------------------------------------------------
hdr "Python syntax (py_compile)"
if have python3; then
  if out="$(python3 -m py_compile main.py src/*.py tests/*.py 2>&1)"; then
    ok "all modules compile"
  else
    bad "py_compile reported errors"; printf '%s\n' "$out" | sed 's/^/    /'; note "$out"
  fi
else
  skip "no python3"
fi

# --- 3. backend import smoke ------------------------------------------------
hdr "Import smoke (backend modules load)"
if have python3; then
  if out="$(python3 -c "import sys; sys.path.insert(0,'src'); import config, core, git, session, storage, api, servers, bashrc, scan; print('ok')" 2>&1)"; then
    ok "config / core / git / session / storage / api / servers / bashrc / scan import"
  else
    bad "a backend module failed to import"; printf '%s\n' "$out" | sed 's/^/    /'; note "$out"
  fi
else
  skip "no python3"
fi

# --- 3b. static analysis (optional) -----------------------------------------
# Catches undefined-name bugs (e.g. a name used without its import) that
# py_compile and import-smoke miss. Skips cleanly if pyflakes isn't installed.
hdr "Static analysis (pyflakes — optional)"
if have python3 && python3 -c "import pyflakes" >/dev/null 2>&1; then
  if out="$(python3 -m pyflakes main.py src/*.py tests/*.py 2>&1)"; then
    ok "pyflakes clean (no undefined names / unused imports)"
  else
    bad "pyflakes found issues"; printf '%s\n' "$out" | sed 's/^/    /'; note "$out"
  fi
else
  skip "pyflakes not installed — 'pip install pyflakes' to catch missing-import bugs early"
fi

# --- 4. js syntax -----------------------------------------------------------
hdr "JS syntax (node --check)"
if have node; then
  for f in public/*.js; do
    [ -e "$f" ] || continue
    if err="$(node --check "$f" 2>&1)"; then
      ok "$f"
    else
      bad "$f"; printf '%s\n' "$err" | sed 's/^/    /'; note "$err"
    fi
  done
else
  skip "no node — JS syntax not checked"
fi

# --- 5. guardrail unit suite ------------------------------------------------
hdr "Guardrail suite (tests/test_security.py)"
if have python3; then
  if out="$(python3 tests/test_security.py 2>&1)"; then
    ran="$(printf '%s\n' "$out" | grep -Eo 'Ran [0-9]+ tests?' | head -1)"
    sk="$(printf '%s\n' "$out" | grep -Eo 'skipped=[0-9]+' | head -1)"
    ok "${ran:-suite passed}${sk:+ ($sk)}"
  else
    bad "guardrail suite failed"; printf '%s\n' "$out" | tail -30 | sed 's/^/    /'; note "$out"
  fi
else
  skip "no python3 — guardrail suite not run"
fi

# --- summary ----------------------------------------------------------------
printf '\n%s------------------------------------------%s\n' "$B" "$Z"
if [ "$FAIL" -eq 0 ]; then
  printf '%s%s ALL CHECKS PASSED %s  %d ok · %d skipped\n' "$B" "$G" "$Z" "$PASS" "$SKIP"
  note "RESULT: PASS — $PASS ok, $SKIP skipped"; RC=0
else
  printf '%s%s CHECKS FAILED %s  %d ok · %d failed · %d skipped\n' "$B" "$R" "$Z" "$PASS" "$FAIL" "$SKIP"
  note "RESULT: FAIL — $PASS ok, $FAIL failed, $SKIP skipped"; RC=1
fi
printf '%slog: %s%s\n' "$D" "$LOG" "$Z"
printf '%s  %s  (%d ok, %d failed, %d skipped)\n' \
  "$STAMP" "$([ "$RC" -eq 0 ] && echo PASS || echo FAIL)" "$PASS" "$FAIL" "$SKIP" \
  >> "$RESULTS/history.log" 2>/dev/null || true
exit "$RC"
