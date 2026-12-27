#!/bin/bash
# Puts this version online. GitHub does it after every push to main; by hand it is
#   npm run deploy -- user@server
set -euo pipefail
cd "$(dirname "$0")/.."
server=${1:?usage: npm run deploy -- user@server}

git fetch -q origin main
if [ -n "$(git status --porcelain --untracked-files=no)" ] || ! git merge-base --is-ancestor HEAD origin/main; then
  echo "Commit and push first: the server takes the code from GitHub."
  exit 1
fi
npx vite build --outDir ../dist/site
COPYFILE_DISABLE=1 tar --no-xattrs -czf - -C dist/site . | ssh "$server" "krikbuzz/deploy/server.sh $(git rev-parse HEAD)"
