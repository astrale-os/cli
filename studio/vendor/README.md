# Vendored packages

Packages the Studio needs that Astrale does not publish to npm yet. Each one is the archive its
own source builds, checked in here so that anyone, CI and the desktop build can install this
repository on its own. `studio/package.json` names the archive with a repository-relative
`file:` path, and `pnpm-lock.yaml` pins its bytes (`integrity`).
`scripts/verify-dependencies.mjs` admits exactly these packages and nothing else: each must be
named there, lie in this folder, be tracked by git, and match the lock.

## `@astrale-os/visual` — `astrale-os-visual-0.1.0.tgz`

The reader of rules (readings, Figures and their check on data, headless and in React) that the
Studio's Rules lens draws with.

- **Source:** [astrale-os/workbench](https://github.com/astrale-os/workbench), `modules/visual`.
- **Commit:** `99e29516abd3f3be72d12a697bb92cb87e12c784` (on `main`): "fix(visual): a Figure keeps
  its wires under every React 19 (#347)".
- **Built with:** `pnpm visual package` at the workbench root, which writes the package to
  `modules/visual/.cache/package`, then `npm pack` in that folder.
- **sha512:** `0BDETmT7u25e1qkh0jxZADtQqlS/CjBXjlo0XivzWZmsCj1tfZNyMm/i1SARJUqLaFhym8hfGGSIV9yMiHn62Q==`

### Refresh it

From a workbench checkout at the commit you want:

```bash
pnpm visual package
cd modules/visual/.cache/package
npm pack --pack-destination <cli>/studio/vendor
```

Then, in this repository:

1. Remove the previous archive. If the version changed, point `@astrale-os/visual` in
   `studio/package.json` at the new file.
2. `pnpm install`, which updates the lock's `integrity`.
3. Update the commit and sha512 above.
4. `node scripts/verify-public-dependency-boundary.mjs` and
   `node --test scripts/*.test.mjs studio/scripts/*.test.mjs`.

Once `@astrale-os/visual` is published to npm, depend on the published version, delete its archive
here, and remove its entry from `vendoredPackages` in the guard.
