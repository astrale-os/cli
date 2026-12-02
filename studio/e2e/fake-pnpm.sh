#!/bin/sh
# Stands in for pnpm in the browser suite (`DOMAIN_STUDIO_PNPM`, see `server.ts`): an install that
# downloads nothing. It fails while a `FAIL_INSTALL` file sits in the install root; otherwise it
# links the packages the fixture's peer Domain already has, and records the lockfile as installed.
set -e
here=$(cd "$(dirname "$0")" && pwd)
echo "Lockfile is up to date, resolution step is skipped"
if [ -f FAIL_INSTALL ]; then
  echo " ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/@astrale-os%2fsdk: Not Found - 404" >&2
  exit 1
fi
mkdir -p node_modules/@astrale-os node_modules/.pnpm
for name in sdk adapter-cloudflare; do
  ln -sfn "$(cd "$here/fixture/peer/node_modules/@astrale-os/$name" && pwd -P)" "node_modules/@astrale-os/$name"
done
cp pnpm-lock.yaml node_modules/.pnpm/lock.yaml
echo "Packages: +2"
echo "Done in 0.1s using pnpm v12.1.0"
