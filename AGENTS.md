# Astrale CLI

Astrale OS is a graph-based operating system. This autonomous repository is the `cli` submodule of the Astrale workspace and owns the `astrale` CLI, the viewer, and distributable Astrale skills.

Domain Studio is developed, tested and released in astrale-os/studio. The CLI embeds it from the `@astrale-os/studio` package at the exact version `package.json` pins, which only the Studio bump (`.github/workflows/studio-bump.yml`) moves; Studio changes go to that repository, not here. To run a Studio checkout in this CLI, `pnpm studio:link <checkout>`; `pnpm studio:unlink` restores the pinned package.

## Repository boundaries

- `workspace:*` may reference only packages owned by this repository. Depend on packages owned by another Astrale repository through published versions.
- Use the checked-in package scripts and configuration as the source of truth for tooling and verification.

## Viewer UI

- Reuse `@astrale-os/ui` and its semantic Tailwind tokens before creating custom components or styles.
- The default CLI cloud setup prepares Chromium, `agent-browser`, `chrome-devtools`, and their corresponding skills, plus the browsers required by the project's Playwright versions.
- For Viewer interface changes, launch the application and verify the changed interactions and visible states in Chromium before considering the work complete. Load the `agent-browser` skill for quick UI smoke checks; use the `chrome-devtools-cli` skill for console, network, and deeper browser diagnosis.
- Use the checked-in Playwright suite (`pnpm test:viewer:browser`) for browser regression checks. The dedicated CI job remains an additional check; it does not replace browser verification during development.

## CLI release operations

For publishing, promoting, verifying, or rolling back a release, follow
[docs/release.md](docs/release.md). Use the promotion script in read-only mode
unless the user explicitly requests promotion of an exact release. A request
to implement or test the workflow does not authorize moving public channels.
