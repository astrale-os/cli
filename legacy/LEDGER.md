# Legacy code ledger

Code the CLI keeps for an older model, as [`docs/legacy.md`](../docs/legacy.md) describes. One row per
item; ids are shared with the skills' ledgers and never reused.

| id | legacy item (file) | replaced by | seam | removal condition | evidence (test) |
| --- | --- | --- | --- | --- | --- |
| L-CLI-3 | The local Domain Studio, `legacyStudioCommand` (`src/commands/studio.ts` and the `studio-*.ts` beside it) | `astrale studio`, the instance's cloud Studio (`src/commands/studio-cloud.ts`) | `astrale studio legacy`, and `astrale studio --embedded` / `--detached` handed over by `legacyLaunch` | The cloud Studio shows a Project's code, its lenses and its agents, and the desktop app no longer launches `astrale studio --embedded` | `src/commands/__tests__/studio-*.test.ts`, `src/commands/__tests__/studio-cloud.test.ts` |

Remaining consumers: the desktop app (gui `desktop/`) launches `astrale studio --embedded`, which
still runs the local Studio; it moves when the desktop app shows the cloud Studio.
