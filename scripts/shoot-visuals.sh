#!/usr/bin/env bash
# Re-take the spec visuals from the walkthrough (docs/learn/review-queue.html).
# Each feature lists its shots in docs/visuals/<Fnn-feature>/shots.tsv:
#   <file.png> <TAB> <width>x<height> <TAB> <#deep-link> <TAB> <caption>
# Usage: scripts/shoot-visuals.sh [docs/visuals/F03-focus ...]   (default: every feature)
set -euo pipefail
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
PAGE="file://$PWD/docs/learn/review-queue.html"
dirs=("$@"); [ ${#dirs[@]} -eq 0 ] && dirs=(docs/visuals/F[0-9]*/)
for d in "${dirs[@]}"; do
  list="${d%/}/shots.tsv"; [ -f "$list" ] || continue
  while IFS=$'\t' read -r file size hash caption; do
    [[ -z "$file" || "$file" == \#* ]] && continue
    [[ "$hash" == *theme=* ]] || hash="$hash&theme=light"   # pin the theme so shots are deterministic
    "$CHROME" --headless=new --hide-scrollbars --disable-gpu --window-size="${size/x/,}" \
      --virtual-time-budget=1500 --screenshot="${d%/}/$file" "$PAGE$hash" >/dev/null 2>&1
    echo "${d%/}/$file"
  done < "$list"
done
