# Legacy code ledger

Code the CLI keeps for an older model, as [`docs/legacy.md`](../docs/legacy.md) describes. One row per
item; ids are shared with the skills' ledgers and never reused.

| id | legacy item (file) | replaced by | seam | removal condition | evidence (test) |
| --- | --- | --- | --- | --- | --- |
| L-CLI-3 | The local Domain Studio, `legacyStudioCommand` (`src/commands/studio.ts` and the `studio-*.ts` beside it) | `astrale studio [path]`, the cloud Studio's interface on the folder (`src/commands/studio-cloud.ts`, `ui: 'cloud'`) | `astrale studio legacy`, and `astrale studio --embedded` without `--ui` (`studioUiOf`), which serve the local page (`ui: 'legacy'`) | The cloud interface covers the local one's agents and authoring, and no desktop app still in use launches `astrale studio --embedded` without `--ui cloud` | `src/commands/__tests__/studio-*.test.ts`, `src/commands/__tests__/studio-cloud.test.ts` |

Remaining consumers: desktop apps (astrale-os/desktop) built before they passed `--ui cloud`
launch `astrale studio --embedded`, which still runs the local Studio for them.
