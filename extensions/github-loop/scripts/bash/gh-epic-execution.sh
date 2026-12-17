#!/usr/bin/env bash
# Replace the Execution block in an epic's body (between the speckit:execution markers)
# with the markdown on stdin, adding the section if it is missing.
# Usage: gh-epic-execution.sh <epic> < block.md
set -euo pipefail
EPIC="$1"; REPO="${REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cat > "$tmp/block.md"
gh issue view "$EPIC" -R "$REPO" --json body -q .body > "$tmp/body.md"
python3 -I - "$tmp/body.md" "$tmp/block.md" > "$tmp/new.md" <<'PY'
import re, sys
body = open(sys.argv[1]).read(); block = open(sys.argv[2]).read().strip()
s, e = '<!-- speckit:execution:start -->', '<!-- speckit:execution:end -->'
sec = f"{s}\n{block}\n{e}"
if s in body and e in body:
    body = re.sub(re.escape(s) + '.*?' + re.escape(e), lambda m: sec, body, flags=re.S)
else:
    body = body.rstrip() + "\n\n## Execution (spec-kit)\n\n" + sec + "\n"
sys.stdout.write(body)
PY
gh issue edit "$EPIC" -R "$REPO" --body-file "$tmp/new.md" >/dev/null && echo "epic #$EPIC: Execution updated"
