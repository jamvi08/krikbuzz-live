#!/bin/bash
# Runs on the server: puts one version online. deploy.sh calls it and sends the built page.
#   server.sh <commit> < page.tar.gz
# The key of GitHub can start nothing but this (see README), so it trusts nothing it is given.
set -euo pipefail
cd "$(dirname "$0")/.."
commit=${1:-${SSH_ORIGINAL_COMMAND:-}}
commit=${commit##* }
[[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo "Which commit?"; exit 1; }
[ -f deploy/.env ] || { echo "First write ~/krikbuzz/deploy/.env (see README)."; exit 1; }

if [ -z "${KRIKBUZZ_LOCKED:-}" ]; then
  # One at a time. Then start again, with the script as it is in the new version.
  exec 9>/tmp/krikbuzz-deploy.lock
  flock -w 600 9
  git fetch -q origin main </dev/null
  git merge-base --is-ancestor "$commit" origin/main || { echo "This commit is not on main."; exit 1; }
  git checkout -q --detach "$commit"
  KRIKBUZZ_LOCKED=1 exec deploy/server.sh "$commit"
fi

page=$(mktemp -d)
trap 'rm -rf "$page"' EXIT
tar -xzf - -C "$page" --no-same-owner
[ -f "$page/index.html" ] || { echo "There is no page in what was sent."; exit 1; }

compose() { sudo docker compose --project-directory deploy "$@" </dev/null; }
compose build -q api1
compose up -d --quiet-pull --wait postgres redis
# One Go server at a time, so that the match goes on and fans stay connected.
for i in 1 2; do
  compose up -d --no-deps "api$i"
  for _ in $(seq 30); do curl -sf "localhost:810$i/api/health" >/dev/null && break; sleep 1; done
  echo "api$i $(curl -sSf "localhost:810$i/api/health")"
done

# First everything new, then the page that asks for it. Old files stay for pages that are still open.
# Files only: a link could lead anywhere.
copy() { rsync -rt --chmod=D755,F644 "$@" /var/www/krikbuzz/; }
copy --exclude /index.html --exclude /sw.js "$page/"
copy "$page/index.html" "$page/sw.js"
echo "Online: $(git log --oneline -1)"
