# Studio loading benchmark

How long Domain Studio takes to load a Project, measured the way a person meets it. Run it before
and after a change to loading, on the same machine, and put both results in the PR.

## A Project to measure

`fixture.ts` writes a synthetic Project: each Domain is the browser fixture (`e2e/fixture`),
amplified. The same options always write the same bytes.

```sh
bun studio/bench/fixture.ts /tmp/bench-24 --domains 24 --scale 4   # 24 big Domains
bun studio/bench/fixture.ts /tmp/bench-3 --domains 3 --scale 1     # a quick one
```

Scale 4 gives each Domain about 155 authored files and a 0.7 MB Schema bundle; 21 of the 24
Domains depend on others. The generator wipes its output folder only when it wrote that folder
itself (it leaves a marker there).

## A launch, timed

```sh
bun studio/bench/launch.ts /tmp/bench-24 --cold --runs 1 --json result.json
```

Each run starts `astrale studio` on the Project with a fresh, empty Studio home. A headless
Chromium then opens the page as soon as the port answers. `--cold` first deletes each Domain's
persisted bundle (`.domain-studio/.cache`), then runs cold and warm. Without it, only the warm run
is made. `--no-browser` times the server alone.

`--constrained` runs the Studio as a small machine would: one Domain read at a time
(`DOMAIN_STUDIO_CONCURRENCY=1`), pinned to two cores on Linux (`taskset -c 0,1`), and on macOS
clamped to the efficiency cores at background priority (`taskpolicy -c background`; macOS cannot
pin a core count). The browser is not constrained. Report a change with a normal and a
constrained run.

`--cli <astrale>` runs a built CLI instead of this checkout's `bin/astrale.ts`: a release
binary, or `dist/astrale.js` from `pnpm build`. Users run a build, and a build starts each
process from its whole program, including the islands that read each Domain. A source checkout loads
its modules one by one instead, and checks its embedded assets in every process. Time a
change to process starts or islands with the CLI as a release builds it:

```sh
bun scripts/build-embedded-assets.ts
bun build --compile --define '__ASTRALE_BUNDLED__=true' bin/astrale.ts --outfile /tmp/astrale
bun studio/bench/launch.ts /tmp/bench-24 --cold --cli /tmp/astrale
```

| Field | What it is |
| --- | --- |
| `cli` | `source`, or the built CLI's path |
| `server.listeningMs` | the port answers |
| `server.landedMs` | each Domain indexed, in order |
| `server.readyMs` | every Domain indexed |
| `page.committedMs`, `page.renderedMs` | the first screen is in the document, then painted |
| `page.overviewMs` | the Project overview is on screen (it may still say it is reading) |
| `page.overviewCompleteMs` | every Domain's local facts are read, and every Domain has its card |
| `page.domainSwitchMs` | each Domain's Structure opened from the overview (`--switch n` Domains) |
| `page.lensSwitchMs` | each lens of the first Domain, switched in turn |
| `page.failures` | what did not draw within its limit; its time reads `null` |

All times are milliseconds from the launch. Other work on the machine moves them a lot, so compare
runs made under the same load, and note the load average with the results.

`--cold` deletes only the Studio's derived state, never a source. Still, point it at a generated
Project or at a copy of a real one, never at a folder someone is working in. Results from a real
Project stay on your machine.
