#!/bin/bash
# Puts the version on GitHub online. Fans stay connected: one Go server is replaced at a time.
#   npm run deploy -- user@server
set -euo pipefail
cd "$(dirname "$0")/.."
server=${1:?usage: npm run deploy -- user@server}

git fetch -q origin main
if [ -n "$(git status --porcelain --untracked-files=no)" ] || [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  echo "Commit and push first: the server takes the code from GitHub."
  exit 1
fi
npx vite build --outDir ../dist/site

ssh "$server" bash -s "$(git remote get-url origin)" <<'END'
set -euo pipefail
[ -d ~/krikbuzz ] || git clone -q "$1" ~/krikbuzz
cd ~/krikbuzz/deploy
git pull -q --ff-only
[ -f .env ] || { echo "First write ~/krikbuzz/deploy/.env (see README)."; exit 1; }
sudo docker compose build -q api1
sudo docker compose up -d --wait postgres redis
for i in 1 2; do
  sudo docker compose up -d --no-deps "api$i"
  for try in $(seq 30); do curl -sf "localhost:810$i/api/health" >/dev/null && break; sleep 1; done
  curl -sf "localhost:810$i/api/health" && echo " api$i"
done
END

# First everything new, then the page that asks for it. Old files stay for pages that are still open.
rsync -a --exclude /index.html --exclude /sw.js dist/site/ "$server:/var/www/krikbuzz/"
rsync -a dist/site/index.html dist/site/sw.js "$server:/var/www/krikbuzz/"
echo "Online: $(git log --oneline -1)"
