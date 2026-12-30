#!/usr/bin/env bash
# Tests the ERP and puts it online on Cloudflare. Run it in Git Bash, from any folder:
#   ./deploy.sh              tests, build, deploy, then checks that the site answers
#   ./deploy.sh --check      the same without putting anything online
#   ./deploy.sh --tested     only build and deploy, right after --check (used by .github/workflows/deploy.yml)
# Any failed step stops it, and what is online stays as it was. The online database is never touched by a deployment.
set -euo pipefail
cd "$(dirname "$0")"

step() { printf '\n== %s\n' "$1"; }
stop() { printf '\nSTOPPED: %s\nNothing new was put online.\n' "$1" >&2; exit 1; }

case "${1:-}" in
  ''|--check|--tested) ;;
  *) stop "I do not know the option $1. Use --check, --tested or nothing." ;;
esac

cf() { (cd cloudflare && npx --no-install cf "$@"); }
log=$(mktemp)
trap 'rm -f "$log"' EXIT

if [ "${1:-}" != --check ]; then
  step 'Cloudflare sign-in'
  # On a build server, CLOUDFLARE_API_TOKEN takes the place of signing in.
  [ -z "${CI:-}" ] || [ -n "${CLOUDFLARE_API_TOKEN:-}" ] || stop 'The secret CLOUDFLARE_API_TOKEN is not set in the GitHub repository.'
  cf auth whoami > "$log" 2>&1 || true
  grep -q '"authenticated": *true' "$log" || stop 'You are not signed in. Run "npx cf auth login" once, then try again.'
  echo 'Signed in.'
fi

if [ "${1:-}" != --tested ]; then
  step 'Packages'
  npm ci --no-audit --no-fund || stop 'The packages could not be installed. Close "npm run dev" if it is running.'

  step 'Tests (about a minute and a half)'
  npm test > "$log" 2>&1 || { tail -n 60 "$log"; stop 'A test failed.'; }
  grep -E '(pass|fail) [0-9]+$' "$log" || true
fi

if [ "${1:-}" = --check ]; then
  step 'Build, without putting it online'
  cf deploy --dry-run || stop 'The build failed.'
  printf '\nAll good. Nothing was put online.\n'
  exit 0
fi

step 'Build and deploy'
version=$(git rev-parse --short HEAD)
[ -z "$(git status --porcelain)" ] || version="$version with uncommitted changes"
cf deploy --message "$version" 2>&1 | tee "$log" || stop 'The deployment failed.'

step 'Check the site'
url=$(grep -oE 'https://[a-z0-9.-]+\.workers\.dev' "$log" | head -n 1 || true)
[ -n "$url" ] || { echo 'Deployed, but the address was not in the output above. Open the site and check it.'; exit 0; }
answers() { curl -fsS --max-time 15 "$url/api/health" 2>/dev/null | grep -q '"ok":true'; }
broken() {
  printf '\nDEPLOYED, BUT %s %s. Look at the logs in the Cloudflare dashboard.\n' "$url" "$1" >&2
  exit 1
}
for try in $(seq 1 12); do
  answers && break
  [ "$try" -lt 12 ] || broken 'does not answer'
  sleep 5
done
# Without visitors Cloudflare puts the ERP to sleep. It must also wake up again.
echo 'It answers. Waiting 25 seconds to see that it wakes up again after a pause.'
sleep 25
answers || answers || broken 'does not answer after a pause'
printf '\nONLINE: %s  (%s)\n' "$url" "$version"
