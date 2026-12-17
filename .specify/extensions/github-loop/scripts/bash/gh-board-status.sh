#!/usr/bin/env bash
# Set the project board Status of an issue. Usage: gh-board-status.sh <issue> <Backlog|Ready|In progress|In review|Done>
set -euo pipefail
ISSUE="$1"; STATUS="$2"; OWNER="${PROJECT_OWNER:-wdonaldson}"; NUM="${PROJECT_NUMBER:-1}"
REPO="${REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
pid=$(gh project view "$NUM" --owner "$OWNER" --format json -q .id)
fjson=$(gh project field-list "$NUM" --owner "$OWNER" --format json)
fid=$(jq -r '.fields[] | select(.name=="Status") | .id' <<<"$fjson")
oid=$(jq -r --arg s "$STATUS" '.fields[] | select(.name=="Status") | .options[] | select(.name==$s) | .id' <<<"$fjson")
url="https://github.com/$REPO/issues/$ISSUE"
item=$(gh project item-add "$NUM" --owner "$OWNER" --url "$url" --format json -q .id)
gh project item-edit --project-id "$pid" --id "$item" --field-id "$fid" --single-select-option-id "$oid" >/dev/null
echo "#$ISSUE -> $STATUS"
