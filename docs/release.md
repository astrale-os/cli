# CLI release lifecycle

The CLI v1 is distributed only as a standalone executable through GitHub
Releases. The `@astrale-os/cli` npm package is deprecated and must never be
published again.

Each current platform archive contains exactly one standalone `astrale`
executable. Project development deploys remotely; Kernel Host owns its own
stable ingress lifecycle. Neither requires a CLI-bundled tunnel executable.

## Release

1. Merge conventional feature and fix pull requests into `main`. Every push to
   `main` runs **Release Please**, which creates or updates the beta release pull
   request automatically. No manual dispatch or environment approval gates that
   pull request. Only `feat`, `fix` and breaking commits make a release:
   `docs`, `chore` and the other hidden types never do. Each CLI embeds the
   release's Skills, so a change under `skills/` reaches customers only in a
   release: type it `fix(skills)` or `feat(skills)`, never `docs`. A merged
   change that no release carries gets one through a commit with a
   `Release-As: <version>` footer.
2. Merge the release pull request when its version, changelog, `package.json`,
   and release manifest are ready. Release Please never merges it automatically.
3. That merge runs **Release Please** again. It creates the `cli/v<version>` tag
   and a draft release, then calls **CLI Release** without another manual
   dispatch or approval.
4. **CLI Release** tests and builds the four Bun 1.5.0 toolchains, each ahead
   of time (`bun compile`) on its own platform. Each CLI embeds Studio, viewer
   assets, and the release's Skills. Current source has no provider binary pin,
   acquisition script, or separate provider license asset.
   Intel macOS builds receive an explicit ad-hoc signature because Bun's built-in
   signer currently handles ARM64 only. macOS builds must pass strict code-signature
   verification both before execution and after archive extraction. A failing signature blocks publication; these
   ad-hoc signatures do not provide Developer ID or Apple notarization.
5. The protected `cli-release` publication job attests the build provenance of
   the four archives, uploads every asset to the draft and only then publishes
   it: publication seals an immutable release, its tag and assets can no longer
   change. It qualifies the published binary, then advances the requested
   channel pointer. Its environment restricts allowed branches; it currently
   requires no manual reviewer approval.
6. The read-only `latest-lag` job compares `latest` with the release. While
   `latest` is behind it, the job posts both versions and the exact promotion
   commands, and fails the run once the oldest release `latest` lacks has waited
   72 hours ([Lag check](#lag-check)).

## Immutable releases

`cli/v<version>` releases are immutable once published: **Enable release
immutability** must stay on in the repository settings (Settings → General →
Releases). The publication job fails, and moves no channel, when a published
version release is not immutable.

## Channels

A channel (`beta`, `latest`) is a pointer, never a release: GitHub seals an
immutable release on any edit, including a release that predates the setting.
Each channel is one file, `<channel>/manifest.json`, on the orphan
`release-channels` branch. It holds the version's manifest with its `channel`
and source `commit`. **CLI Release** writes the `beta` pointer after
qualifying the immutable release, and only to a descendant of the commit it
holds; promotion writes `latest`. The pointer only selects a version: clients
download bytes from that `cli/v<version>` release.

Never edit, upload to, or retag the historical `beta` and `latest` releases.
Editing `beta` on 2026-11-02 sealed it on the 1.0.0-beta.155 archives, so
binaries that still read `releases/download/beta` stay on that version, and
`latest` stays on its last promoted version for binaries that read
`releases/download/latest`. Both are complete and safe; such installations
move on by reinstalling.

The provenance of an archive is verifiable without trusting the release that
serves it:

```bash
gh attestation verify astrale-linux-x64.tar.gz --repo astrale-os/cli \
  --signer-workflow astrale-os/cli/.github/workflows/cli-release.yml
```

Never edit release versions or push release tags manually. `CLI Release` may be
dispatched directly only to recover an existing version or create an explicit
canary; it has no push or tag trigger.

### Recover a channel pointer

When a run published and qualified its release but failed at **Publish channel
pointer**, the release is complete; only the `beta` pointer did not move. A
rerun of that run uses the release tooling of its own commit
(`github.workflow_sha`), so it repeats a tooling failure. Dispatching
`CLI Release` for the version uses `main`'s tooling but rebuilds and re-attests
the four archives, and stops before the pointer unless every rebuilt archive is
byte-identical to the sealed one.

Instead, once the fix is on `main`, an authorized operator moves the pointer
with `main`'s tooling, then reruns the failed jobs:

```bash
# From an up-to-date main checkout, with authenticated gh. Not concurrently with a publication.
manifest_dir="$(mktemp -d)"
gh release download "cli/v<version>" --repo astrale-os/cli --pattern manifest.json --dir "$manifest_dir"
GITHUB_REPOSITORY=astrale-os/cli \
  EXPECTED_COMMIT="$(gh api "repos/astrale-os/cli/commits/cli/v<version>" --jq .sha)" \
  node scripts/publish-channel-pointer.mjs beta "$manifest_dir/manifest.json"

# The rerun re-attests the same archives, uploads nothing to the sealed release and finds beta
# already there. Its success is what qualifies the release for promotion to latest.
gh run rerun <failed-run-id> --repo astrale-os/cli --failed
```

The script writes one commit to `release-channels`, replacing
`beta/manifest.json`, and only when the release commit descends from the one
`beta` holds. It writes no release, tag or asset.

## Verification

```bash
gh run list --repo astrale-os/cli --workflow "Release Please" --limit 5
gh release view --repo astrale-os/cli "cli/v<version>"
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/release-channels/beta/manifest.json
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/release-channels/latest/manifest.json
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
astrale --version
astrale update --check --json
astrale skills status --json
```

Every `cli/v<version>` release must contain `manifest.json`,
`sha256sums.txt`, and all four platform archives (`darwin`/`linux` by
`arm64`/`x64`). Every current archive contains exactly `astrale`. The manifest
records the release version, compiled `binaryVersion`, channel, repository, and
four required asset digests. It uses the existing single-binary format (no
`schemaVersion` field), which already installed CLIs understand; it does not
introduce a new manifest API. A closure, version, checksum, or
native smoke mismatch fails `CLI Release` before publication.

## Installed bytes

The installer and `astrale update` read a channel only for the version its
pointer names (`<channel>/manifest.json` on the `release-channels` branch).
They download the manifest, checksums and archive from that version's
`cli/v<version>` release, which GitHub seals once it is published, and refuse
a release whose manifest describes another version. They never download from a
channel release. `astrale update --check` reads only the channel pointer. An
`ASTRALE_DOWNLOAD_BASE` or `ASTRALE_UPDATE_BASE` mirror is read as is.

`install.sh` is served from `main` and reads the `latest` pointer by default,
so that pointer must exist before this behavior reaches `main`.

## Compatibility

Compatibility is forward-only: an existing standalone installation can upgrade
to a current single-binary release. The current installer, updater, and release
workflow do not install, repair, or reconstruct retired two-binary releases.

Upgrading a historical CLI to a current release replaces the CLI and clears the
obsolete cohort metadata. It does not delete a retained companion or license:
the installer cannot establish ownership of arbitrary pre-existing files from
their names alone. Current Project development never discovers or launches them.
Old SDK projects using the historical local-development adapter are not migrated
by updating the CLI; update their SDK and Project configuration together.

To qualify an already released standalone CLI against a candidate without
changing either installation or user state:

```bash
node scripts/qualification/standalone-upgrade-e2e.mjs /path/to/previous/astrale /path/to/candidate/astrale
```

The check uses disposable installs, tests checksum refusal, upgrades with a
missing or unusable retained companion, verifies exact executable bytes and
metadata, and confirms the companion was never launched. Native release builds
also exercise this migration using their newly built executable.

## Required controls

- `main` requires pull requests and blocks force-pushes and deletion. It
  currently requires zero approvals and no status checks, code-owner review, or
  last-pusher approval.
- Opening, updating, and finalizing the Release Please pull request requires no
  environment approval. The `cli-release` publication environment restricts
  allowed branches and currently has no required reviewer.
- npm Trusted Publishing is revoked. Package publishing requires an interactive
  human with 2FA and rejects granular tokens; the `beta` dist-tag is absent and
  every published version is deprecated.
- `.github/CODEOWNERS` documents release ownership, and the release contract
  tests detect policy drift; neither is currently a merge requirement.

## Promote an existing release to latest

The installer and new CLI builds default to `latest`, the manually selected release. Ordinary
Release Please publication still advances `beta`; it never advances `latest`. A beta version remains
a beta version when promoted. `latest` is our explicit download tag, independent of GitHub's automatic
“Latest release” designation. The CLI npm package stays frozen.

Only current single-binary releases can be promoted. Historical two-binary manifests are
rejected before any public write, including during rollback.

From a checkout with Node and authenticated `gh`:

```bash
# Discover exact cli/v tags; ignore the historical beta/latest channel releases.
gh release list --repo astrale-os/cli --limit 20 --json tagName,publishedAt

# Read-only: require an immutable release, qualify the source workflow, download all six
# assets, and verify their hashes.
node scripts/promote.mjs cli/v1.0.0-beta.133
```

After the workflow is on `main`:

```bash
# Preview, no public writes and no environment approval.
gh workflow run promote.yml --repo astrale-os/cli --ref main \
  -f release=cli/v1.0.0-beta.133

# Apply only when the user requests this exact release.
gh workflow run promote.yml --repo astrale-os/cli --ref main \
  -f release=cli/v1.0.0-beta.133 -f apply=true

gh run list --repo astrale-os/cli --workflow promote.yml --limit 10 \
  --json databaseId,displayTitle,status,conclusion,url
gh run watch <matching-run-id> --repo astrale-os/cli --exit-status
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/release-channels/latest/manifest.json
astrale update --channel latest --check --json
```

Apply uses the existing protected `cli-release` environment and `GITHUB_TOKEN`, and serializes with
ordinary channel publication. The existing environment rules apply; promotion adds no new approval
gate. The script checks a successful binary publication qualification
on the exact release commit (including reusable CLI Release jobs within Release Please), all archive
hashes, checksums, and the manifest, and refuses a release that is not immutable. It then writes the
`latest` pointer (that manifest with `channel: latest` and the release commit) and verifies it. It
writes no release, asset or tag, and never executes tooling from the selected old release.

### Lag check

Promotion is the only thing that moves `latest`, so a forgotten promotion leaves every default
installation behind. After each release, the `latest-lag` job of **CLI Release** compares `latest`
with the release it qualified:

- `latest` is current, or ahead of a recovered older release: the job passes.
- `latest` is behind: a notice names both versions, the number of releases between them, and the
  exact preview and apply commands for the new release.
- The oldest published release `latest` lacks has waited 72 hours, or `latest` names no release: the
  same message is an error and the job fails the run.

72 hours lets a release published before a weekend wait for its review without failing, while a
stalled channel fails on the next release. The wait runs from the oldest missing release, so a burst
of releases in one day does not trip it early. A deliberate hold fails every release after it until
`latest` is promoted. That failure is intended.

The failed job fails the run, not the release: promotion accepts a release whose run failed only in
`latest-lag`. After promoting, rerun that job alone to clear the run.

### First activation

There is no public `latest` CLI channel until the first authorized promotion. **Seed it before
rolling out the installer default change**, otherwise bare installation will fail with a missing
manifest. An authorized operator can seed a qualified existing release with
`node scripts/promote.mjs <exact-cli-tag> --apply` from this checkout before merging. Then merge the
changes, release a CLI beta containing the new updater default, and promote that version. This setup
change alone must not seed or publish anything.

Old binaries still default to `beta`, including when an old release is selected for rollback. Use
`astrale update --channel latest` explicitly to move those installations to the selected channel.
New binaries use `latest` by default; `--channel beta` opts into the moving beta for that run. For
installation before activation or for deliberate beta consumption, use `ASTRALE_CHANNEL=beta`.
A bare `astrale update` (and Studio's Update badge) never moves an installation back to an older
release of another channel: a beta installation ahead of `latest` stays put until `latest` catches up.
No implicit fallback to beta is used when latest is absent or unavailable.

### Rerun and rollback

Rerunning the same promotion writes nothing. To roll back, select a previous qualified, immutable
`cli/v...` release with the same command; `astrale update --channel latest` permits moving to it
even if older than the installed version. After a rollback, the [lag check](#lag-check) counts
from the oldest release `latest` lacks, so the next release can fail it at once. SDK and CLI
releases are promoted separately: verify the intended pair against the deployed Kernel.

A pointer is one file, so a promotion replaces it atomically. Local `--apply` is for authorized
bootstrap/recovery using an existing `gh` login; do not run it concurrently with workflow publication.
