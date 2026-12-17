#!/usr/bin/env bash
# Layaider — release gate: classify every tracked file against release.manifest,
# refuse to copy anything unexpected, then mirror the [ship] set into a release
# folder and secret-scan the copy. One command, one PASS/FAIL banner.
#
#   bash scripts/release_prep.sh                       # dry-run: classify only
#   bash scripts/release_prep.sh ../Layaider-release   # gate + mirror + scan
#   bash scripts/release_prep.sh ../Layaider-release --prune   # also delete stale files in the target
#
# Why: the dev repo tracks internal/ working docs; the public repo must not get
# them. The manifest declares [ship] vs [no-ship]; a tracked file in NEITHER (or
# BOTH) is a SURPRISE — the copy is aborted and the surprises are written to a
# review file so a human classifies them in scripts/release.manifest first. This
# replaces hand-picking files at release time.
#
# Exit: 0 = clean (and mirrored, if a target was given), 1 = surprises / secret
#       findings / mismatch, 2 = setup error.
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)" || { echo "cannot resolve repo root"; exit 2; }
cd "$ROOT" || exit 2
MANIFEST="$ROOT/scripts/release.manifest"
[ -f "$MANIFEST" ] || { echo "missing $MANIFEST"; exit 2; }

TARGET="${1:-}"; PRUNE=0
[ "${2:-}" = "--prune" ] && PRUNE=1
[ "$TARGET" = "--prune" ] && { PRUNE=1; TARGET=""; }

RESULTS="$ROOT/tests/results"; mkdir -p "$RESULTS" 2>/dev/null || true
REVIEW="$RESULTS/release-review-needed.txt"
LOG="$RESULTS/release-prep.log"; : > "$LOG" 2>/dev/null || LOG=/dev/null

if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; R=$'\033[31m'; Y=$'\033[33m'; D=$'\033[2m'; Z=$'\033[0m'
else B=''; G=''; R=''; Y=''; D=''; Z=''; fi
FAIL=0
log()  { printf '%s\n' "$*" | tee -a "$LOG"; }
hdr()  { printf '\n%s== %s ==%s\n' "$B" "$1" "$Z"; printf '\n== %s ==\n' "$1" >> "$LOG"; }
bad()  { printf '  %s[hit]%s  %s\n' "$R" "$Z" "$1"; printf '  [hit]  %s\n' "$1" >> "$LOG"; FAIL=1; }
ok()   { printf '  %s[ok]%s   %s\n' "$G" "$Z" "$1"; printf '  [ok]   %s\n' "$1" >> "$LOG"; }
note() { printf '  %s%s%s\n' "$D" "$1" "$Z"; printf '  %s\n' "$1" >> "$LOG"; }

# --- read the manifest into two glob lists --------------------------------
SHIP_GLOBS=(); NOSHIP_GLOBS=(); section=""
while IFS= read -r line || [ -n "$line" ]; do
  line="${line%%$'\r'}"                                   # strip CR (Windows checkouts)
  case "$line" in
    '#'*|'') continue ;;
    '[ship]')    section="ship"; continue ;;
    '[no-ship]') section="noship"; continue ;;
    '['*']')     section=""; continue ;;   # any other section (e.g. [phone]) — not our concern
  esac
  line="$(printf '%s' "$line" | sed -E 's/^[[:space:]]+//;s/[[:space:]]+$//')"
  [ -z "$line" ] && continue
  [ "$section" = "ship" ]   && SHIP_GLOBS+=("$line")
  [ "$section" = "noship" ] && NOSHIP_GLOBS+=("$line")
done < "$MANIFEST"

matches_any() { local p="$1"; shift; local g; for g in "$@"; do case "$p" in $g) return 0 ;; esac; done; return 1; }

printf '%sLayaider release gate%s  %s%s%s\n' "$B" "$Z" "$D" "$ROOT" "$Z"

# --- classify every tracked file ------------------------------------------
hdr "Classify tracked files vs release.manifest"
SHIP=(); SURPRISE=()
ship_n=0; excl_n=0
while IFS= read -r f; do
  [ -z "$f" ] && continue
  s=1; matches_any "$f" "${SHIP_GLOBS[@]}" && s=0
  n=1; matches_any "$f" "${NOSHIP_GLOBS[@]}" && n=0
  if [ $s -eq 0 ] && [ $n -ne 0 ]; then SHIP+=("$f"); ship_n=$((ship_n+1))
  elif [ $n -eq 0 ] && [ $s -ne 0 ]; then excl_n=$((excl_n+1))
  else SURPRISE+=("$f"); fi
done < <(git ls-files)

if [ "${#SURPRISE[@]}" -gt 0 ]; then
  { echo "# Files not classified 1:1 by scripts/release.manifest — classify each as [ship] or [no-ship] there, then re-run."; echo "# (matching NEITHER list, or BOTH.)"; printf '%s\n' "${SURPRISE[@]}"; } > "$REVIEW"
  bad "${#SURPRISE[@]} unclassified/ambiguous file(s) — NOT copying. See $REVIEW"
  printf '%s\n' "${SURPRISE[@]}" | sed 's/^/        /'
else
  ok "all $((ship_n+excl_n)) tracked files classified 1:1 ($ship_n ship · $excl_n no-ship)"
  rm -f "$REVIEW" 2>/dev/null || true
fi

# --- mirror + secret-scan (only with a target and no surprises) -----------
if [ -n "$TARGET" ] && [ "$FAIL" -eq 0 ]; then
  TABS="$(cd "$(dirname "$TARGET")" 2>/dev/null && pwd)/$(basename "$TARGET")" || TABS=""
  case "$TABS" in
    "$ROOT"|"$ROOT"/*) hdr "Mirror"; bad "refusing: release folder is inside the repo ($TABS)"; ;;
    "") hdr "Mirror"; bad "cannot resolve target path: $TARGET"; ;;
    *)
      hdr "Mirror [ship] -> $TABS"
      mkdir -p "$TABS" 2>/dev/null || { bad "cannot create $TABS"; }
      if [ -d "$TABS" ]; then
        for f in "${SHIP[@]}"; do mkdir -p "$TABS/$(dirname "$f")" 2>/dev/null; cp -p "$ROOT/$f" "$TABS/$f"; done
        ok "copied $ship_n file(s)"
        # stale = files in target (excluding .git) not in the ship set
        STALE=()
        while IFS= read -r tf; do
          rel="${tf#$TABS/}"; case "$rel" in .git/*|.git) continue ;; esac
          matches_any "$rel" "${SHIP[@]}" || STALE+=("$rel")
        done < <(find "$TABS" -type f 2>/dev/null)
        if [ "${#STALE[@]}" -gt 0 ]; then
          if [ "$PRUNE" -eq 1 ]; then
            for rel in "${STALE[@]}"; do rm -f "$TABS/$rel"; done
            note "pruned ${#STALE[@]} stale file(s) from the release folder"
          else
            bad "${#STALE[@]} stale file(s) in the release folder (not in [ship]) — re-run with --prune to remove:"
            printf '%s\n' "${STALE[@]}" | sed 's/^/        /'
          fi
        fi
        # secret-scan the mirrored copy via the existing scanner
        hdr "Secret scan of the release copy"
        if bash "$ROOT/scripts/public_check.sh" "$TABS" >>"$LOG" 2>&1; then
          ok "public_check.sh: no personal/secret findings in the release copy"
        else
          bad "public_check.sh flagged the release copy (see $LOG) — do NOT push"
        fi
      fi ;;
  esac
elif [ -z "$TARGET" ]; then
  hdr "Mirror"; note "dry-run (classify only). Pass a target folder to mirror + scan: bash scripts/release_prep.sh ../Layaider-release"
fi

printf '\n%s------------------------------------------%s\n' "$B" "$Z"
if [ "$FAIL" -eq 0 ]; then printf '%s%s RELEASE-READY%s\n' "$B" "$G" "$Z"
else printf '%s%s NOT RELEASE-READY: see above%s\n' "$B" "$R" "$Z"; fi
printf '%slog: %s%s\n' "$D" "$LOG" "$Z"
exit "$FAIL"
