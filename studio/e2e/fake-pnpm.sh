#!/bin/sh
# Stands in for pnpm in the browser suite (`DOMAIN_STUDIO_PNPM`, see `server.ts`): an install that
# downloads nothing. It fails while a `FAIL_INSTALL` file sits in the install root. Frozen, it needs
# the lockfile, as pnpm does; otherwise it writes one where none is (`fake-pnpm-lock.yaml`, the
# peer Domain's packages). Then it links the packages the fixture's peer Domain already has, and
# records the lockfile as installed.
set -e
here=$(cd "$(dirname "$0")" && pwd)
case " $* " in
  *" --frozen-lockfile "*)
    if [ ! -f pnpm-lock.yaml ]; then
      echo " ERR_PNPM_NO_LOCKFILE  Cannot install with \"frozen-lockfile\" because pnpm-lock.yaml is absent" >&2
      exit 1
    fi
    echo "Lockfile is up to date, resolution step is skipped"
    ;;
  *) echo "Resolving: total 2, reused 2" ;;
esac
if [ -f FAIL_INSTALL ]; then
  echo " ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/@astrale-os%2fsdk: Not Found - 404" >&2
  exit 1
fi
[ -f pnpm-lock.yaml ] || cp "$here/fake-pnpm-lock.yaml" pnpm-lock.yaml
mkdir -p node_modules/@astrale-os node_modules/.pnpm
for name in sdk adapter-cloudflare; do
  ln -sfn "$(cd "$here/fixture/peer/node_modules/@astrale-os/$name" && pwd -P)" "node_modules/@astrale-os/$name"
done
cp pnpm-lock.yaml node_modules/.pnpm/lock.yaml
echo "Packages: +2"
echo "Done in 0.1s using pnpm v12.1.0"
