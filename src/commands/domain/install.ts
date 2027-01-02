import type { CommandDefinition } from '../../program/index'

import { ADMIN_TARGET_OPTIONS } from '../../lib/admin/target'
import { WAIT_TIMEOUT_OPTION } from '../../program/options'
import { installByReference, type ReferenceInstallOpts } from './release-install'

export default {
  name: 'install',
  description: 'Install one or more domains on an instance in one atomic Kernel operation',
  afterHelpText: `
Behavior:
  Installation is durable. In online mode the CLI waits for its outcome up to
  --timeout (110000 ms without it), which bounds the install request and its
  wait together: the reads and the pre-check before it do not count. The CLI
  reports success only after completion. An installation that ended failed
  exits 2, one refused as an operation conflict or while another schema change
  is active (SCHEMA_CHANGE_ACTIVE) exits 5, any other failure exits 1. One
  not ended when the CLI stops waiting (--timeout, or --no-wait) is no
  failure: the CLI prints its execution and the commands that follow it and
  exits 0 (--json on stdout: no "changed", "follow" waits for it). --json
  retains its execution ID and exact status.
  An operation names one request and its outcome is final. Follow an
  installation by its execution ("observe": execution status, "follow":
  execution result --wait); once it ended (failed or cancelled), try
  again without --operation ("fresh"). An installation the Kernel refused
  outright runs nothing; --json adds "execution": null only when the refusal
  proves that no execution was recorded. --no-wait returns without waiting.
  Ctrl-C stops waiting, never the installation: the CLI names its execution
  and exits 130.
  When the outcome is unknown (no answer, or an answer that cannot tell), the
  installation may have started: run the command the CLI prints ("resend"),
  the same one with its --operation, never one without it. The CLI saved the
  request before sending it, the --token excepted: it sends that request again
  (--json: "savedRequest": true), reads and plans nothing, and reports the
  recorded outcome (--json: "replayed"), or starts it once if it never did. A
  command that asks for something else under that operation is refused, exit 5.
  Your own --operation, for automation, is planned like any install when no
  request is saved under it. If the id already belongs to another request, even
  the same command planned from another state, the install is refused as an
  operation conflict: nothing starts, the CLI names the execution the id
  belongs to and its outcome, and exits 5. When the answer names the execution
  the Kernel recorded, the CLI prints the commands that follow it instead
  (--json: "execution", "follow", "observe").

  --dry-run asks the Kernel whether this same install would be accepted now, and
  installs nothing; the Domain's server still receives POST /install. Nothing
  is confirmed or saved. Exit 0: accepted, or nothing to install; 2: refused, 5
  while another schema change is active; 75: could not be told, ask again; 1:
  not asked, or a Kernel too old to answer. --json: "dryRun": true and "answer":
  "yes" or "nothing" on stdout, "no" or "unknown" on stderr.

  --mode maintenance opens a Root-only repair session; other callers are
  blocked while it is open. The CLI watches it within --timeout while it
  drains the Instance, until it awaits its first command, then prints the
  commands it accepts and exits 0 (--no-wait: no watch). It waits for explicit
  Execution signals, not for this CLI process. Retain its execution ID,
  inspect its status and repair the data before applying the target with
  domain installation apply; execution cancel attempts the source schema.
  Never delete or force-cancel it as a normal recovery step: those actions
  can leave the source schema uncertified.

  URL references (https://, or http:// for a local Host) go straight to the
  instance Kernel through the public install syscall, on any instance you can
  authenticate to (managed, bookmarked, or local), with your own authority.
  Several URLs install together in ONE atomic Kernel operation: either every
  Domain moves, or none does. Use it when Domains depend on each other.

  Before installing, the CLI reads what each URL serves (release.json),
  refuses two references to the same origin, and pins the
  exact release digest it read, so the Kernel refuses anything else. After the
  install, it reads the installed releases back and verifies each pin. A
  deployment that answers 503 (not serving yet) to that read is read again for
  up to 60 s; a Kernel refusal of the install itself is never resent.

  A version reference names a published version instead of a URL: the syntax
  decides, a version goes to the registry and a URL is installed as is.
    - <origin>@1.5.0 (or @2.0.0-rc.1): exactly that version, a pre-release or
      a yanked one included (a yanked version installs with a warning);
    - <origin>@1.5: the highest stable 1.5.x that is not yanked.
  A major alone (@1), a range or build metadata is refused. The CLI reads the
  Domain's Publications in the Admin registry (--admin / --admin-url, or the
  configured Admin target) with your own identity: a private Domain needs
  domain_installer (or domain_admin), held directly or through a Group, and
  one you cannot read is reported as not found. The version becomes its
  Publication's deployment URL and release digest: the CLI checks that the
  deployment still serves that release, and the Kernel refuses any other.
  With --root, the registry is read as the account that asks for root access:
  the one --as names, else the one a command without --as uses on Admin. The
  Root only installs. An old saved root identity (--as <name>-root) has no
  account there: the registry is then read as that same default account, which
  the CLI names. --registry-as <identity> names the reader.
  Versions and URLs mix in one atomic install. If Admin cannot answer, a
  version reference fails before any install. URLs alone read Admin only to
  propose a compatible version of a dependent the pre-check finds broken.

  Before the install is sent, a pre-check runs the Kernel's compatibility
  engine on what you can read, in both directions: each Domain you install
  must find what it uses in its dependencies as the install leaves them, and
  each installed Domain you do not name must still find what it uses in every
  dependency you upgrade. A Domain whose installed schema you cannot read is
  reported as not evaluated. For each installed dependent it finds broken, the
  CLI proposes the highest stable, non-yanked published version built against
  the new revision, and the grouped install that adds them. The pre-check is
  advisory: the install is still sent and the Kernel decides. --json carries
  it as the "precheck" member of the report, and of a refusal for dependency
  or dependent compatibility.

  A Domain can declare schedules (onSchedule): every instance that installs
  it starts those callables on time, acting as the Domain. Before the install
  is sent, the CLI lists each root's schedules on the instance, compared with
  the installed release: + new, ~ changed (and what changed), - removed, or
  unchanged. When one is new or changed, it asks once at a terminal; --yes
  skips the question. Nothing is asked without a terminal, with --json or
  --ci: --json carries the listing as "precheck"."schedules". A paused
  Schedule stays paused across an upgrade that keeps its name.

  An issuer change is never silent. When a URL serves another issuer than the
  one its origin is installed under, the install needs consent, which the
  Kernel records in the installation:
    - a new deployment of the same line (same <line>- prefix and routing
      domain): --allow-issuer-change;
    - any other change: --allow-issuer-change=<origin>;
    - or, at a terminal, typing the origin to confirm.
  The replaced issuer keeps working while its in-flight work drains;
  --revoke-previous cuts it at the activation instead. The first install of an
  origin from a deployment URL needs no consent: the CLI notes that the
  deployment claims the origin, unverified.

Examples:
  $ astrale execution status <execution-id> -i staging.on.astrale.cloud --root --json
  $ astrale domain installation apply <execution-id> -i staging.on.astrale.cloud --root --json
  $ astrale execution result <execution-id> --wait -i staging.on.astrale.cloud --root --json
  $ astrale domain install issues.astrale.app@1.5 -i acme.on.astrale.cloud        # highest stable 1.5.x
  $ astrale domain install crm.acme.dev@1.5.0 -i acme.on.astrale.cloud --dry-run  # would it be accepted?
  $ astrale domain install crm.acme.dev@1.5.0 https://employees.example -i staging.on.astrale.cloud  # mixed, atomic
  $ astrale domain install https://crm.workers.dev -i staging.on.astrale.cloud    # one URL, to the instance kernel
  $ astrale domain install https://agencies.example https://employees.example -i staging.on.astrale.cloud  # grouped, atomic
  $ astrale domain install <new-deployment-url> --allow-issuer-change -i staging.on.astrale.cloud  # same line
  $ astrale domain install <deployment-url> --allow-issuer-change=crm.acme.dev -i staging.on.astrale.cloud  # other line
  $ astrale domain install http://localhost:8787 --token "$INSTALL_TOKEN"         # private Domain on a local Host
`,
  arguments: [
    {
      name: 'references',
      description: 'Deployment URLs and versions (<origin>@<version>) to install together',
      required: true,
      variadic: true,
    },
  ],
  options: [
    ...ADMIN_TARGET_OPTIONS,
    {
      flags: '--mode <mode>',
      description: 'Online install (default), or a Root-only maintenance repair session',
      choices: ['online', 'maintenance'],
    },
    {
      flags: '--validation-scope <scope>',
      description: 'Validate incrementally (default) or revalidate all retained data',
      choices: ['incremental', 'full'],
    },
    {
      flags: '--validation-counts <counts>',
      description: 'Sample failures (default) or count all validation failures',
      choices: ['sample', 'exact'],
    },
    {
      flags: '--no-wait',
      description: 'Return the durable execution state without waiting for completion',
    },
    {
      flags: '--dry-run',
      description: 'Ask whether this install would be accepted, without installing',
    },
    {
      flags: '--token <token>',
      description: 'Bearer token for a private domain delivery endpoint (one URL reference only)',
    },
    {
      flags: '--operation <uuid>',
      description:
        'Operation to send again, as printed after an unknown outcome; or your own id, for automation',
    },
    {
      flags: '--registry-as <identity>',
      identity: true,
      description: 'Identity that reads version references in the Admin registry (default: --as)',
    },
    {
      flags: '--allow-issuer-change [origin]',
      description:
        'Consent to an issuer change: bare, every new deployment of the same line; --allow-issuer-change=<origin>, any change of that origin (repeatable; the origin only after =)',
      repeatable: true,
    },
    {
      flags: '--yes',
      description: 'Install without asking to confirm new or changed schedules',
    },
    {
      flags: '--revoke-previous',
      description:
        'With an issuer change, cut the replaced issuer at the activation instead of draining it',
    },
    WAIT_TIMEOUT_OPTION,
  ],
  action: async (references: [string, ...string[]], opts: ReferenceInstallOpts) => {
    await installByReference(references, opts)
  },
} satisfies CommandDefinition
