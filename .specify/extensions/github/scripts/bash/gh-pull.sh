#!/usr/bin/env bash
# Fetch a feature epic and its sub-issues into specs/<NNN-feature>/github/.
# Usage: gh-pull.sh <epic-number> [repo]   -> prints JSON {FEATURE_DIR, EPIC, FEATURE_ID}
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"   # paths below are relative to the repo root
EPIC="$1"; REPO="${2:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
title=$(gh issue view "$EPIC" -R "$REPO" --json title -q .title)
# Epic titles look like "Epic: F03 Focus"; the feature number becomes the spec number.
fid=$(grep -oE '(^|[^A-Za-z0-9])F[0-9]{2}([^0-9]|$)' <<<"$title" | head -1 | grep -oE '[0-9]{2}')
[ -n "$fid" ] || { echo "Epic #$EPIC title has no Fnn feature id: $title" >&2; exit 1; }
slug=$(sed -E 's/^Epic: F[0-9]{2} //; s/[^A-Za-z0-9]+/-/g; s/^-|-$//g' <<<"$title" | tr 'A-Z' 'a-z' | cut -c1-40 | sed 's/-$//')
dir="specs/0${fid}-${slug}"
mkdir -p "$dir/github"
gh issue view "$EPIC" -R "$REPO" --json number,title,body,labels,milestone,url,state > "$dir/github/epic.json"
gh issue view "$EPIC" -R "$REPO" --json body -q .body > "$dir/github/epic.md"
gh api "repos/$REPO/issues/$EPIC/sub_issues?per_page=100" \
  --jq '[.[] | {number, title, state, labels: [.labels[].name], milestone: .milestone.title, body}]' > "$dir/github/issues.json"
date -u +%Y-%m-%dT%H:%M:%SZ > "$dir/github/pulled-at"
printf '{"FEATURE_DIR":"%s","EPIC":%s,"FEATURE_ID":"F%s","REPO":"%s"}\n' "$dir" "$EPIC" "$fid" "$REPO"
