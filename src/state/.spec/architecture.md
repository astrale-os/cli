# CLI state architecture

This module owns CLI filesystem placement, the durable file-transition primitives shared by state
registries, and each registry's persistence admission. `createPaths` captures explicit and
environment coordinates once. `atomicWrite` publishes one complete `0600` file through a
same-directory temporary file. `withFileLock` bounds cross-process read-modify-write exclusion and
releases its lock on every terminal path.

The identity registry admits only the V1 envelope into one semantic `IdentityStore`. Missing files
seed an empty store without writing. Unversioned, invalid, and unsupported-version files remain
untouched and fail before any transition. Format upgrade is not the registry's concern: before a
command runs, the CLI entry point upgrades a convertible pre-V1 registry once under its lock and
keeps the exact prior bytes at `identities.json.v0.bak` (`src/lib/legacy-state.ts`). Identity
orchestration owns key and IdP-session effects above this module and validates the registry before
requesting login credentials.

An IdP identity's `profile` (the account's email and name, as its IdP asserts them) is persisted as
the V1 entry's `claims` record under the OIDC names `email` and `name`. Released CLIs refuse any
entry member they do not know, but admit any `claims` record and carry it through every rewrite
except their own sign-in, which replaces it with the claims of the token it was issued. Decoding
reads a profile from either form, so the profile survives both until the next sign-in or session
refresh records it again. Nothing else is kept in `claims`: no token and no session state.

The exchange registry owns a versioned `exchange.Artifact`. Each V2 entry is keyed by the atomic
`(Kernel issuer, Domain issuer, source issuer, source subject)` identity and stores one inspected
Domain credential, expiry, and the exact registered Kernel User proven when that credential was
minted, together with the exact upstream source issuer and subject that selected the entry. This lets
a warm command validate and reuse the credential before any network `whoami` without accepting a
refresh result filed under another source identity.
V1 is not migrated or retained; it is discarded and replaced by the next exact exchange. Exact
reads consume the current atomic snapshot without waiting behind an unrelated network refresh.
Refreshes and invalidations reuse the bounded file-lock and atomic-write primitives and maintain
owner-only directory and file modes.

The session-route registry is a separate representation adapter for Kernel Client's versioned,
bounded confidential route artifact. Kernel Client exclusively owns route keying, admission, expiry,
and stale/miss recovery. CLI owns only synchronous owner-private JSON I/O so a new CLI process can
reuse admitted routing state without an Admin-specific shortcut. Writes are atomic snapshots; a
lost concurrent cache update or any read/write failure is only a future cold route miss and cannot
change product correctness.
Authentication logout and identity deletion remove this artifact together with exchanged Domain
credentials so locally retired authority does not leave reusable destination bearers behind.

`savedRequests` keeps requests that can change something, one `0600` file each in a `0700` directory,
from before they are sent until their outcome is known, so that the very same request can be sent
again. Its consumer owns the strict schema, which admits no credential, and decides when an outcome
is known. `astrale issue --retry` and the `--operation` of an install or uninstall read it.

Shape decoding and format admission remain with each semantic registry. Commands do not
call these primitives directly, and Kernel Client owns no CLI filesystem state.

```mermaid
flowchart LR
  C[CLI command] --> I[identity orchestration]
  I --> R[IdentityStore transition]
  R --> L[withFileLock]
  L --> A[atomicWrite V1]
  A --> F[identities.json]
  P[createPaths] --> R
```
