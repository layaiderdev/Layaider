#!/usr/bin/env bash
# Layaider — public-readiness scanner.
#
# Checks that nothing personal or secret has crept back into what would be
# published, and (optionally) that a chosen RELEASE FOLDER matches the current
# source and is itself clean. Same spirit as tests/run.sh: one command, one
# PASS/FAIL banner, a log under tests/results/ (gitignored).
#
#   bash scripts/public_check.sh                  # scan the source tree
#   bash scripts/public_check.sh /path/to/release # register + validate a release folder
#
# Suggested alias (see internal/DEV_ENVIRONMENTS.md):
#   alias laycheck='cd ~/layaider && bash scripts/public_check.sh'
#
# WHAT IT SCANS
#   - Generic secret patterns (built in here, safe to commit): token formats,
#     private-key headers, non-local IPs.
#   - Literal needles you add over time (usernames, real emails, old project
#     names, passwords found along the way). These live in the GITIGNORED file
#     scripts/public_check.local — never committed, never shipped. The engine
#     itself stays free of personal strings so it is safe to publish.
#
# Exit: 0 = clean / matched, 1 = findings or mismatch, 2 = setup error.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)" || { echo "cannot resolve repo root"; exit 2; }
cd "$ROOT" || exit 2

LOCAL_NEEDLES="$ROOT/scripts/public_check.local"   # gitignored literal needles
ALLOW="$ROOT/scripts/public_check.allow"           # gitignored: known-benign matches to suppress
REF_FILE="$ROOT/scripts/.public_check_ref"         # gitignored: release folder + source signature

# Cleaned allowlist (drop comments/blanks); flt() removes allowlisted lines from
# any match stream. Empty/absent allowlist = pass everything through.
ALLOW_TMP="$(mktemp 2>/dev/null || echo "${TMPDIR:-/tmp}/pc_allow.$$")"
grep -vE '^[[:space:]]*(#|$)' "$ALLOW" 2>/dev/null > "$ALLOW_TMP" || true
flt() { grep -vFf "$ALLOW_TMP" 2>/dev/null; }
RESULTS="$ROOT/tests/results"; mkdir -p "$RESULTS" 2>/dev/null || true
LOG="$RESULTS/public-check.log"; : > "$LOG" 2>/dev/null || LOG=/dev/null

if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; D=$'\033[2m'; Z=$'\033[0m'
else B=''; G=''; R=''; Y=''; D=''; Z=''; fi

FAIL=0
log()  { printf '%s\n' "$*" | tee -a "$LOG"; }
hdr()  { printf '\n%s== %s ==%s\n' "$B" "$1" "$Z"; printf '\n== %s ==\n' "$1" >> "$LOG"; }
bad()  { printf '  %s[hit]%s  %s\n' "$R" "$Z" "$1"; printf '  [hit]  %s\n' "$1" >> "$LOG"; FAIL=1; }
ok()   { printf '  %s[ok]%s   %s\n' "$G" "$Z" "$1"; printf '  [ok]   %s\n' "$1" >> "$LOG"; }
note() { printf '  %s%s%s\n' "$D" "$1" "$Z"; printf '  %s\n' "$1" >> "$LOG"; }

# Mask the middle of a matched secret so the log never stores it in full.
mask() { sed -E 's/([A-Za-z0-9_+/.:@-]{4})[A-Za-z0-9_+/.:@-]{4,}/\1…/g'; }

# Generic secret patterns — safe to keep in a committed file (no real values).
SECRET_RES=(
  'gh[pousr]_[A-Za-z0-9]{20,}'           # GitHub tokens (ghp_, gho_, ghs_, ...)
  'github_pat_[A-Za-z0-9_]{20,}'         # GitHub fine-grained PAT
  'sk-(or-v1-)?[A-Za-z0-9]{20,}'         # OpenAI / OpenRouter keys
  'AKIA[0-9A-Z]{16}'                     # AWS access key id
  'xox[baprs]-[A-Za-z0-9-]{10,}'         # Slack tokens
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'   # private key blocks
)
# Non-local IPv4 (allow 127.x and 0.0.0.0).
IP_RE='\b(([0-9]{1,3})\.){3}[0-9]{1,3}\b'

# Build the list of files that would actually be PUBLISHED from a dir.
# Tracked files if it's a git repo (what `git push` sends); otherwise everything
# except .git and the things .gitignore would drop.
shippable_files() {
  local dir="$1"
  if git -C "$dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git -C "$dir" ls-files
  else
    ( cd "$dir" && find . -type f -not -path './.git/*' | sed 's|^\./||' )
  fi
}

# A signature of a dir's shippable content (sorted per-file hashes).
signature() {
  local dir="$1" f
  if ! command -v sha256sum >/dev/null 2>&1; then echo "no-sha"; return; fi
  shippable_files "$dir" | LC_ALL=C sort | while IFS= read -r f; do
    [ -f "$dir/$f" ] && printf '%s  %s\n' "$(sha256sum "$dir/$f" | cut -d' ' -f1)" "$f"
  done | sha256sum | cut -d' ' -f1
}

# Scan one directory's shippable files for needles + secret patterns + IPs.
# $1 dir, $2 label.
scan_dir() {
  local dir="$1" label="$2" f hits=0
  hdr "Scan: $label ($dir)"

  # 1. literal needles (gitignored local file): usernames, emails, old names…
  if [ -f "$LOCAL_NEEDLES" ]; then
    local needles; needles="$(grep -vE '^\s*(#|$)' "$LOCAL_NEEDLES" 2>/dev/null)"
    if [ -n "$needles" ]; then
      while IFS= read -r f; do
        [ -f "$dir/$f" ] || continue
        # Emit matches as relpath:line:content so the allowlist filters uniformly.
        local m; m="$(printf '%s\n' "$needles" | while IFS= read -r n; do
          [ -n "$n" ] && grep -Fin -- "$n" "$dir/$f" 2>/dev/null | sed "s|^|$f:|"; done | flt)"
        if [ -n "$m" ]; then
          bad "$f — personal needle:"; printf '%s\n' "$m" | mask | sed 's/^/        /'
          hits=$((hits+1))
        fi
      done < <(shippable_files "$dir")
    fi
  else
    note "no scripts/public_check.local — add literal needles (username, email, old names) there"
  fi

  # 2. generic secret patterns + 3. non-local IPs
  while IFS= read -r f; do
    [ -f "$dir/$f" ] || continue
    for re in "${SECRET_RES[@]}"; do
      local m; m="$(grep -Ein -- "$re" "$dir/$f" 2>/dev/null | sed "s|^|$f:|" | flt)"
      [ -n "$m" ] && { bad "secret-like in $f:"; printf '%s\n' "$m" | mask | sed 's/^/        /'; hits=$((hits+1)); }
    done
    # IPs: flag any non-loopback / non-0.0.0.0
    local ipm; ipm="$(grep -Eo -- "$IP_RE" "$dir/$f" 2>/dev/null | grep -vE '^(127\.|0\.0\.0\.0)' | sed "s|^|$f:|" | flt)"
    [ -n "$ipm" ] && { bad "external IP in $f:"; printf '%s\n' "$ipm" | sed 's/^/        /'; hits=$((hits+1)); }
  done < <(shippable_files "$dir")

  [ "$hits" -eq 0 ] && ok "no personal/secret findings in shippable files"
  return 0
}

printf '%sLayaider public-readiness scan%s  %s%s%s\n' "$B" "$Z" "$D" "$ROOT" "$Z"
printf '%s%s%s\n' "$D" "$(date '+%Y-%m-%d %H:%M:%S')" "$Z"

# --- 1. scan the source tree ------------------------------------------------
scan_dir "$ROOT" "source (this working tree)"
SRC_SIG="$(signature "$ROOT")"

# --- 2. release folder: register / validate ---------------------------------
TARGET="${1:-}"
SAVED_DIR=""; SAVED_SIG=""
[ -f "$REF_FILE" ] && { SAVED_DIR="$(sed -n '1p' "$REF_FILE")"; SAVED_SIG="$(sed -n '2p' "$REF_FILE")"; }
[ -z "$TARGET" ] && TARGET="$SAVED_DIR"

if [ -n "$TARGET" ]; then
  if [ ! -d "$TARGET" ]; then
    hdr "Release folder"; bad "registered release folder not found: $TARGET"
    note "re-register with: bash scripts/public_check.sh /path/to/release"
  else
    scan_dir "$TARGET" "release folder"
    TGT_SIG="$(signature "$TARGET")"
    hdr "Release ↔ source match"
    if [ "$TGT_SIG" = "$SRC_SIG" ]; then
      ok "release folder matches the current source version"
    else
      bad "release folder does NOT match the current source version"
      note "shippable content differs. If this is expected (you re-synced the"
      note "release), re-register to validate the new copy:"
      note "    bash scripts/public_check.sh \"$TARGET\""
      # Show what differs, by file.
      if command -v sha256sum >/dev/null 2>&1; then
        diff <(shippable_files "$ROOT" | LC_ALL=C sort) \
             <(shippable_files "$TARGET" | LC_ALL=C sort) | grep -E '^[<>]' \
          | sed 's/^</    only in source: /; s/^>/    only in release: /' | head -40
      fi
    fi
    # Save the chosen folder + the source signature it was checked against.
    { printf '%s\n%s\n' "$TARGET" "$SRC_SIG"; } > "$REF_FILE" 2>/dev/null || true
  fi
else
  hdr "Release folder"
  note "none registered. To track a release copy, run once with its path:"
  note "    bash scripts/public_check.sh /path/to/release"
fi

# --- banner -----------------------------------------------------------------
printf '\n%s------------------------------------------%s\n' "$B" "$Z"
if [ "$FAIL" -eq 0 ]; then
  printf '%s%s PUBLIC-READY: no findings %s\n' "$B" "$G" "$Z"
else
  printf '%s%s NOT PUBLIC-READY: findings above %s\n' "$B" "$R" "$Z"
fi
printf '%slog: %s%s\n' "$D" "$LOG" "$Z"
rm -f "$ALLOW_TMP" 2>/dev/null
exit "$FAIL"
