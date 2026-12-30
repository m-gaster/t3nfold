#!/bin/sh
# Installed as post-commit and post-merge in this Mac's shared Git hooks directory.
set -eu
[ "$(git symbolic-ref -q HEAD)" = refs/heads/main ] || exit 0
revision=$(git rev-parse HEAD)
unset $(git rev-parse --local-env-vars)
export PATH="$HOME/.nvm/versions/node/v22.12.0/bin:/opt/homebrew/bin:$PATH"
cd "$HOME/Library/Application Support/t3nfold/runtime"
[ "$(git symbolic-ref -q HEAD)" = refs/heads/chief/runtime ] || {
  echo "Expected chief/runtime in the live checkout" >&2
  exit 1
}
git diff --quiet HEAD -- || { echo "Live checkout has local edits" >&2; exit 1; }
git merge --ff-only "$revision"
[ "$(git rev-parse HEAD)" = "$revision" ] || { echo "Runtime is ahead of main" >&2; exit 1; }
npm run build
launchctl kickstart -k "gui/$(id -u)/local.t3nfold.chief"
curl --fail --silent --show-error --retry 12 --retry-connrefused --retry-delay 1 \
  --max-time 5 --output /dev/null http://127.0.0.1:4191/
echo "t3nfold is serving $revision"
