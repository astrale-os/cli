import { defineLaw } from '@astrale-os/spec/authoring'

export const CLI_CONNECTION_TARGET = defineLaw({
  id: 'CLI-CONNECTION-TARGET',
  statement:
    'Explicit URL, explicit instance, active bookmark, managed lookup, and Admin target selection preserve the existing precedence while returning the exact invocation URL and issuer separately.',
  tests: [
    {
      file: '__tests__/target.test.ts',
      id: 'TEST-CLI-CONNECTION-SELECTS-EXACT-TARGET',
    },
  ],
})

export const CLI_CONNECTION_ADMIN_CALL = defineLaw({
  id: 'CLI-CONNECTION-ADMIN-CALL',
  statement:
    'A command run on the Admin kernel resolves it exactly like Admin Domain operations (configured target, Admin bookmark, or URL with its Admin Domain issuer), never from -i/--url or the active instance, and selects a callable credential as on any other target: the declaring Domain issuer the Admin kernel installation names.',
  tests: [
    {
      file: '../commands/__tests__/call-admin.test.ts',
      id: 'TEST-CLI-CALL-ADMIN-SET-SECRET',
    },
    {
      file: '../commands/__tests__/call-admin.test.ts',
      id: 'TEST-CLI-CALL-ADMIN-REFUSES-INSTANCE-SELECTORS',
    },
  ],
})

export const CLI_CONNECTION_DOMAIN_EXCHANGE = defineLaw({
  id: 'CLI-CONNECTION-DOMAIN-EXCHANGE',
  statement:
    'A target with an explicit Domain issuer first admits an exact live caller-only exchange credential selected by the persisted IdP issuer and subject; any credential that adds Domain self or other authority is rejected. Only a miss resolves fresh source authority and asks the Kernel Client to exchange it at that Domain issuer (whoami at the exact Kernel, a delegation preserving that User for the Domain audience, the discovered standard endpoint), maps each Client exchange failure reason to its CLI error code, and returns a Domain token bound back to the same Kernel. Missing or mismatched local identity metadata falls through, and there is no inferred issuer or legacy broker fallback.',
  tests: [
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-USES-PERSISTED-EXCHANGE-BEFORE-SOURCE-REFRESH',
    },
    {
      file: '__tests__/exchange.test.ts',
      id: 'TEST-CLI-EXCHANGE-WHOAMI-DELEGATE-EXCHANGE-CACHE',
    },
    {
      file: '__tests__/exchange.test.ts',
      id: 'TEST-CLI-EXCHANGE-NO-LEGACY-FALLBACK',
    },
    {
      file: '__tests__/exchange.test.ts',
      id: 'TEST-CLI-EXCHANGE-REJECTS-DOMAIN-SELF-AUTHORITY',
    },
    {
      file: '../state/__tests__/exchange-credentials.test.ts',
      id: 'TEST-CLI-EXCHANGE-CACHE-REJECTS-DOMAIN-SELF-AUTHORITY',
    },
  ],
})

export const CLI_CONNECTION_OUTDATED_IDENTITY = defineLaw({
  id: 'CLI-CONNECTION-OUTDATED-IDENTITY',
  statement:
    'WHEN a Kernel refuses with 2002 a stored key identity that signs as that Kernel itself, and the Kernel no longer publishes its key, the CLI MUST fail with IDENTITY_OUTDATED naming the identity; when the key is still published or the Kernel does not answer, the refusal stands unchanged.',
  tests: [
    {
      file: '__tests__/outdated-identity.test.ts',
      id: 'TEST-CLI-CONNECTION-NAMES-OUTDATED-IDENTITY',
    },
  ],
})

export const CLI_CONNECTION_SOURCE_CREDENTIAL = defineLaw({
  id: 'CLI-CONNECTION-SOURCE-CREDENTIAL',
  statement:
    'Every invocation resolves its source credential at the pinned source Kernel, under the live Session operation signal, before routing; a remote destination receives a delegate carrier bounded strictly inside the source credential lifetime, never the source credential itself. An opaque or raw source credential is presented as it is, an explicit bearer must cover the command window, and a caller-principal nested credential skips the Domain exchange while keeping the selected human principal.',
  tests: [
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-RESOLVES-SOURCE-AUTH-BEFORE-ROUTING',
    },
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-BOUNDS-REMOTE-CARRIER-TO-SOURCE-LIFETIME',
    },
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-USES-RAW-SOURCE-CREDENTIAL',
    },
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-CALLER-PRINCIPAL-SKIPS-DOMAIN-EXCHANGE',
    },
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-PROPAGATES-AUTH-CANCELLATION',
    },
  ],
})

export const CLI_CONNECTION_ROOT = defineLaw({
  id: 'CLI-CONNECTION-ROOT',
  statement:
    'A --root session presents only a root token that Admin issued to the selected person and whose issuer, audience and expiry match the exact target Kernel. The token is renewed once it no longer covers the next request and, like every route and exchanged credential derived from it, is never written to disk; a refusal by Admin fails the command as its own failure, before the request is sent. Only the id of the Admin Instance is remembered across commands: when Admin refuses it, or answers with the token of another Kernel, that token is not used and the Instance is looked up again. --root is rejected with --creds, with --anonymous and on the Admin kernel, and reads the receipts of Executions started with it.',
  tests: [
    { file: '__tests__/root.test.ts', id: 'TEST-CLI-CONNECTION-ROOT-TOKEN-RENEWED' },
    { file: '__tests__/root.test.ts', id: 'TEST-CLI-CONNECTION-ROOT-TOKEN-VERIFIED' },
    { file: '__tests__/root.test.ts', id: 'TEST-CLI-CONNECTION-ROOT-INSTANCE-REMEMBERED' },
    { file: '__tests__/root.test.ts', id: 'TEST-CLI-CONNECTION-ROOT-REFUSAL-NAMES-ADMIN' },
    { file: '__tests__/root.test.ts', id: 'TEST-CLI-CONNECTION-ROOT-EXCLUSIVE' },
    { file: '__tests__/root.test.ts', id: 'TEST-CLI-CONNECTION-ROOT-LEAVES-NOTHING-ON-DISK' },
    {
      file: '__tests__/execution.test.ts',
      id: 'TEST-CLI-CONNECTION-ROOT-READS-EXECUTION-RECEIPT',
    },
  ],
})

export const CLI_CONNECTION_EXPLICIT_ANONYMOUS = defineLaw({
  id: 'CLI-CONNECTION-EXPLICIT-ANONYMOUS',
  statement:
    'An explicit anonymous selection suppresses ambient, bookmark-default, and local credentials by omitting the Host credential capability; it is rejected before connection construction when combined with --as, --root or --creds.',
  tests: [
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-OMITS-EXPLICIT-ANONYMOUS-CREDENTIAL',
    },
    {
      file: '__tests__/session.test.ts',
      id: 'TEST-CLI-CONNECTION-REJECTS-ANONYMOUS-CREDENTIAL-CONFLICT',
    },
  ],
})

export const CLI_CONNECTION_SOURCE_ISSUER = defineLaw({
  id: 'CLI-CONNECTION-SOURCE-ISSUER',
  statement:
    'CLI constructs ClientSession once with sourceIssuer equal to the selected ConnectionTarget issuer independently from its invocation URL, so path-multiplexed Kernels do not substitute root Publication discovery; every credential hop repeats that pin.',
  tests: [
    {
      file: '__tests__/session.test.ts',
      id: 'TEST-CLI-CONNECTION-PINS-SOURCE-ISSUER',
    },
  ],
})

export const CLI_CONNECTION_ISSUER_DISCOVERY = defineLaw({
  id: 'CLI-CONNECTION-ISSUER-DISCOVERY',
  statement:
    'When invocation URL and issuer differ, liveness probes resolve OIDC metadata at the pinned issuer and reject metadata that declares any other issuer before fetching its keys.',
  tests: [
    {
      file: '../lib/__tests__/meta.test.ts',
      id: 'TEST-CLI-CONNECTION-PROBES-PINNED-ISSUER',
    },
    {
      file: '../lib/__tests__/meta.test.ts',
      id: 'TEST-CLI-CONNECTION-REJECTS-DISCOVERY-ISSUER-MISMATCH',
    },
  ],
})

export const CLI_AUTH_REGISTRATION_TARGET = defineLaw({
  id: 'CLI-AUTH-REGISTRATION-TARGET',
  statement:
    'Key identity registration lookup uses the same target key for bookmark, managed, Admin, and direct URL calls that identity registration stores, and signs the registered (issuer, subject). A key identity with no registration for the target and no issuer of its own, under the unconfigured CLI issuer, is refused before any request with an error naming the identity and the target Kernel.',
  tests: [
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-USES-PERSISTED-EXCHANGE-BEFORE-SOURCE-REFRESH',
    },
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-REFUSES-UNREGISTERED-KEY-IDENTITY',
    },
  ],
})

export const CLI_SELF_AUTHENTICATED_PRINCIPAL = defineLaw({
  id: 'CLI-SELF-AUTHENTICATED-PRINCIPAL',
  statement:
    '@self resolves inside the command-owned Client Session from authenticated Identity.whoami on the selected target, so resolution and dispatch share one lifecycle and delegated carriers never use an unverified JWT subject or stale local registration.',
  tests: [
    {
      file: '__tests__/self.test.ts',
      id: 'TEST-CLI-SELF-USES-AUTHENTICATED-EFFECTIVE-PRINCIPAL',
    },
  ],
})

export const CLI_CONNECTION_TERMINAL_CLOSE = defineLaw({
  id: 'CLI-CONNECTION-TERMINAL-CLOSE',
  statement:
    'The Client Session and direct source-Auth client close exactly once after action success, failure, or cancellation.',
  tests: [
    {
      file: '__tests__/session.test.ts',
      id: 'TEST-CLI-CONNECTION-CLOSES-OWNED-CLIENTS',
    },
  ],
})

export const CLI_CONNECTION_TIMEOUT = defineLaw({
  id: 'CLI-CONNECTION-TIMEOUT',
  statement:
    'The CLI accepts only a positive integer timeout before constructing a Client Session, applies it to source-Auth and Session operations, and requires exchanged and destination-carrier authority to cover that timeout plus the bounded receipt margin before destination dispatch.',
  tests: [
    {
      file: '__tests__/session.test.ts',
      id: 'TEST-CLI-CONNECTION-REJECTS-INVALID-TIMEOUT-BEFORE-OPEN',
    },
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-CARRIER-COVERS-COMMAND-TIMEOUT',
    },
    {
      file: '__tests__/exchange.test.ts',
      id: 'TEST-CLI-EXCHANGE-REJECTS-INSUFFICIENT-LIFETIME',
    },
  ],
})

export const CLI_CONNECTION_REFUSAL_RESEND = defineLaw({
  id: 'CLI-CONNECTION-REFUSAL-RESEND',
  statement:
    'When an invocation is refused with a Protocol retry delay and the refusal proves that nothing of it ran, a CLI Session waits that delay and sends it again within the request timeout. A refusal of the Kernel proves it; one from the address of a Domain proves it only when its response declares the request undispatched, and otherwise surfaces at once, its outcome unknown. A declaration beside a failure without a retry delay means nothing. One call may be sent again without that proof, by its own command: one that carries its own request id and is found by it, as an issue report is. That command, and one that only reads, repeats its call after the delay asked for and within the time of the command, and never repeats what the Session already sent again. It stops when the next attempt could not end before the deadline, after one resend per second of the timeout, or on cancellation, and the last refusal then surfaces unchanged. That nothing ran does not prove that nothing was recorded: whatever ends a request sent to the Kernel again says nothing of the sends before it, and its outcome is unknown unless an Execution is named. One function decides when a declaration proves that nothing was left behind either: always from the address of a Domain, and from the Kernel only for a call its command knows to be of a plain Function of a Domain on its own server, never for an install, an uninstall, a durable Function or a callable the command does not know. A transport failure whose outcome is unknown, OUTCOME_UNKNOWN, and every refusal without a retry delay surface at once.',
  tests: [
    {
      file: '__tests__/resend.test.ts',
      id: 'TEST-CLI-CONNECTION-RESENDS-REFUSAL-AFTER-ITS-DELAY',
    },
    {
      file: '__tests__/resend.test.ts',
      id: 'TEST-CLI-CONNECTION-RESENT-IS-SENT-BEFORE',
    },
    {
      file: '__tests__/resend.test.ts',
      id: 'TEST-CLI-CONNECTION-SURFACES-REFUSAL-BEFORE-DEADLINE',
    },
    {
      file: '__tests__/resend.test.ts',
      id: 'TEST-CLI-CONNECTION-NEVER-RESENDS-UNSETTLED-OUTCOMES',
    },
    {
      file: '__tests__/resend.test.ts',
      id: 'TEST-CLI-CONNECTION-BOUNDS-REFUSAL-RESENDS',
    },
    {
      file: '__tests__/resend.test.ts',
      id: 'TEST-CLI-CONNECTION-NEVER-RUNS-A-FUNCTION-TWICE',
    },
    {
      file: '__tests__/resend.test.ts',
      id: 'TEST-CLI-CONNECTION-RESENDS-UNDISPATCHED',
    },
    {
      file: '__tests__/resend.test.ts',
      id: 'TEST-CLI-CONNECTION-KERNEL-DECLARATION-NEEDS-PLAIN',
    },
    {
      file: '../commands/__tests__/call.test.ts',
      id: 'TEST-CLI-CALL-RUNS-A-REFUSED-FUNCTION-ONCE',
    },
  ],
})

export const CLI_CONNECTION_CA_SCOPE = defineLaw({
  id: 'CLI-CONNECTION-CA-SCOPE',
  statement:
    'A selected bookmark CA file changes only the Fetch capability owned by this connection and leaves non-HTTPS requests on the injected fallback Fetch.',
  tests: [
    {
      file: '__tests__/ca-fetch.test.ts',
      id: 'TEST-CLI-CONNECTION-SCOPES-CUSTOM-CA-TO-HTTPS-FETCH',
    },
  ],
})

export const CLI_CONNECTION_PUBLIC_SEMANTIC_REASON = defineLaw({
  id: 'CLI-CONNECTION-PUBLIC-SEMANTIC-REASON',
  statement:
    'Machine-mode Kernel command failures preserve the admitted ResponseError code and public semantic reason so scripts can distinguish conflicts such as revision guards and required data migrations without parsing prose.',
  tests: [
    {
      file: '__tests__/errors.test.ts',
      id: 'TEST-CLI-CONNECTION-PRESERVES-PUBLIC-SEMANTIC-REASON',
    },
  ],
})

export const CLI_CONNECTION_TYPED_ERROR_PRESENTATION = defineLaw({
  id: 'CLI-CONNECTION-TYPED-ERROR-PRESENTATION',
  statement:
    'The command boundary maps typed Client failure identity, transport context, phase, and invocation-only delivery evidence without parsing a private cause; a typed CLI failure keeps its code, message, hint, and details; acquisition never receives retry advice, unknown native failures have one non-blank unexpected diagnostic, and raw causes appear only under explicit debug output.',
  tests: [
    {
      file: '__tests__/errors.test.ts',
      id: 'TEST-CLI-CONNECTION-MAPS-TYPED-TRANSPORT',
    },
    {
      file: '__tests__/errors.test.ts',
      id: 'TEST-CLI-CONNECTION-PRESENTS-BOUNDED-REPAIRS',
    },
    {
      file: '__tests__/errors.test.ts',
      id: 'TEST-CLI-CONNECTION-ADMITS-BOUNDED-REASONS',
    },
    {
      file: '__tests__/errors.test.ts',
      id: 'TEST-CLI-CONNECTION-PRESENTS-TYPED-DETAILS',
    },
    {
      file: '__tests__/errors.test.ts',
      id: 'TEST-CLI-CONNECTION-FAILURE-SAFETY',
    },
  ],
})

export const CLI_CONNECTION_UNREADABLE_DATA = defineLaw({
  id: 'CLI-CONNECTION-UNREADABLE-DATA',
  statement:
    'Decoding received data stays strict: a field or format this CLI does not know is never dropped. A Bundle the SDK decoder refuses, wherever the CLI decoded it, and any Schema introspection answer it cannot decode, fail as CLI_OUTDATED naming the CLI version, what was read, and each refusal with its pointer, and say to update the CLI; never as an unexpected internal failure. Kernel refusals, transport failures and the CLI own failures keep their identity.',
  tests: [
    {
      file: '__tests__/errors.test.ts',
      id: 'TEST-CLI-CONNECTION-UNREADABLE-BUNDLE-IS-OUTDATED',
    },
    {
      file: '__tests__/unreadable.test.ts',
      id: 'TEST-CLI-CONNECTION-UNREADABLE-BUNDLE-IS-OUTDATED',
    },
    {
      file: '__tests__/unreadable.test.ts',
      id: 'TEST-CLI-CONNECTION-UNREADABLE-ANSWER-IS-OUTDATED',
    },
    {
      file: '__tests__/unreadable.test.ts',
      id: 'TEST-CLI-CONNECTION-UNREADABLE-KEEPS-OTHER-FAILURES',
    },
  ],
})

export const CLI_CONNECTION_GRAPH_COMMAND_ACTS_FOR_ITSELF = defineLaw({
  id: 'CLI-CONNECTION-GRAPH-COMMAND-ACTS-FOR-ITSELF',
  statement:
    "A graph command (`get`, `query`, `mutate`) presents the selected identity on every target, a managed Instance, a bookmark that names an explicit exact Domain issuer and the Admin alike: it is bounded by the identity's own rules and by no Domain principal, so it never exchanges at the target's Domain issuer. A callable keeps its own credential rule.",
  tests: [
    {
      file: '../commands/__tests__/graph-acts-for-itself.test.ts',
      id: 'TEST-CLI-GRAPH-COMMAND-ACTS-FOR-ITSELF',
    },
  ],
})

export const CLI_CONNECTION_MANAGED_USER_ACTS_FOR_ITSELF = defineLaw({
  id: 'CLI-CONNECTION-MANAGED-USER-ACTS-FOR-ITSELF',
  statement:
    "A managed Instance derives no exchange Domain from its route: its users act for themselves. Re-running `astrale instance use <domain>` resets a managed bookmark to act so; an explicit exact Domain issuer a user sets on any bookmark is still exchanged at by the commands that act through the target's Domain, never by a graph command.",
  tests: [
    {
      file: '../lib/__tests__/instance-target.test.ts',
      id: 'TEST-CLI-INSTANCE-MANAGED-USER-ACTS-FOR-ITSELF',
    },
    {
      file: '../lib/__tests__/instance-concurrency.test.ts',
      id: 'TEST-CLI-INSTANCE-USE-RESETS-MANAGED-ISSUER',
    },
  ],
})

export const CLI_CONNECTION_INSTALLED_ISSUER = defineLaw({
  id: 'CLI-CONNECTION-INSTALLED-ISSUER',
  statement:
    "A callable of an installed Domain, the Shell's included, exchanges at the issuer the source Kernel's pin names for its origin, read with schema.inspect through the Session that authenticates the source caller. The installation cache remembers what the pin named per source Kernel, so a later command exchanges there, or selects the Domain credential persisted under that issuer before resolving the source credential, without reading the pin again. A persisted credential the Kernel refuses with 2002 is forgotten, so no later command selects it again. A consented reinstall changes the issuer within one installation, so the record is healed, never trusted: a fresh exchange that fails as a moved issuer would (issuer unknown or 2002) reads the pin once more and retries once only when it moved, and keeps its failure and what the session holds when the pin cannot be read again; any failure of a command that relied on the remembered issuer forgets it, and so does any Kernel call of that command the Kernel refuses with 2002, even one the command recovers from, so the next command reads the pin and no command sends a stale remembered issuer after one has failed; a command that read the pin itself keeps the record. In every bookmark registry, labelled or unlabelled, every explicit exact Domain issuer is the user's and wins, whatever its value. Every bookmark write rewrites the registry with the format label. A pin the Kernel refuses to read (the Domain absent or not ready, the read denied or not served) or answers with invalid evidence fails with a typed error naming its cause; other read failures keep their own classification.",
  tests: [
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-DEPLOYMENT-ISSUER',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-STALE-ISSUER-RECOVERS-ONCE',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-ISSUER-UNRESOLVED',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-READ-FAILURE-KEEPS-CLASSIFICATION',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-READ-ONCE-PER-BOOKMARK',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-REINSTALL-HEALS-WITHIN-COMMAND',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-STALE-ISSUER-NEVER-SENT-TWICE',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-CONCURRENT-REFUSALS-HEAL',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-FAILURE-FORGETS-REMEMBERED-ONLY',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-REFUSED-CREDENTIAL-FORGOTTEN',
    },
    {
      file: '__tests__/credential.test.ts',
      id: 'TEST-CLI-CONNECTION-INSTALLED-ISSUER-SERVES-EXCHANGE',
    },
    {
      file: '__tests__/installed-issuer.test.ts',
      id: 'TEST-CLI-INSTALLED-SHELL-INSPECT-DECODED',
    },
    {
      file: '../lib/__tests__/instance.test.ts',
      id: 'TEST-CLI-INSTANCE-LABELLED-REGISTRY-ISSUER-KEPT',
    },
  ],
})

export const CLI_CONNECTION_CALLABLE_ISSUER_REMEMBERED = defineLaw({
  id: 'CLI-CONNECTION-CALLABLE-ISSUER-REMEMBERED',
  statement:
    'A callable command reads the installed Domain of its declaring origin once per source Kernel and reuses the remembered issuer, or the Kernel-hosted verdict, without opening a discovery Session. Any failure of a command that relied on a remembered issuer forgets it, so the next command reads the installation again; a remembered issuer grants nothing, because the Kernel still admits every exchanged credential. An unusable cache is a miss.',
  tests: [
    { file: '__tests__/callable-target.test.ts', id: 'TEST-CLI-CALLABLE-ISSUER-READ-ONCE' },
    {
      file: '__tests__/callable-target.test.ts',
      id: 'TEST-CLI-CALLABLE-ISSUER-FORGOTTEN-ON-FAILURE',
    },
  ],
})

export const CLI_CONNECTION_OUTCOME_WAIT = defineLaw({
  id: 'CLI-CONNECTION-OUTCOME-WAIT',
  statement:
    'A command that waits for the end of an Execution goes on asking until the wait it was given passed, whatever the Kernel answers before: an Execution recorded whose run does not exist yet is answered at once. Once the wait passed without an outcome, the command reads the state and says that the Execution runs only when it does, or that it has not started yet. That status is read within the time of the command, and a command that does not wait never waits for it: one the Kernel does not answer leaves the state unknown. Each read that follows a recorded install or uninstall ends, whatever the Kernel does: with --timeout, no sooner than that time asks; without it, once its wait passed and a lost answer was asked again. It then fails with what the Kernel last answered, and is said silent only when it answered nothing.',
  tests: [
    {
      file: '../commands/__tests__/execution-observation.test.ts',
      id: 'TEST-CLI-CONNECTION-WAIT-BEFORE-THE-RUN',
    },
    {
      file: '../commands/__tests__/execution-observation.test.ts',
      id: 'TEST-CLI-CONNECTION-STATUS-READ-IS-BOUNDED',
    },
    {
      file: '__tests__/installation-result.test.ts',
      id: 'TEST-CLI-CONNECTION-INSTALL-WAIT-BEFORE-THE-RUN',
    },
    {
      file: '__tests__/installation-result.test.ts',
      id: 'TEST-CLI-CONNECTION-INSTALL-READS-ARE-BOUNDED',
    },
  ],
})

export const CLI_CONNECTION_REQUEST_STATE = defineLaw({
  id: 'CLI-CONNECTION-REQUEST-STATE',
  statement:
    'One function decides, from a failure and what its command knows of the request, whether the request never left, was refused, may have had its effect or started. Only it makes the state that lets a command say nothing started. Where the code of an answer leaves the outcome unknown, only an entry of its closed list, held on a rule of the Kernel, proves that an install or uninstall call recorded nothing: any other cause, one this CLI does not know included, leaves it unknown. A refusal its code alone shows says that nothing ran, never that no Execution was recorded or that the operation is unused. While the outcome is unknown, no line says that nothing was installed or advises a new install. An install, an uninstall or the creation of an Instance that may have started names its own operation to send again, never a fresh one; any other call that may have run names no repetition, unless its command knows that one is safe; a refusal a Function of a Domain can have passed on is one of a call that may have run, whichever command met it, unless that command only reads: one that only reads and was given no answer says that it can be run again. A command that fails before it sends its call, install or uninstall says that it did not send it. An Execution already answered, or named by an unknown outcome, stays named.',
  tests: [
    {
      file: '__tests__/installation-result.test.ts',
      id: 'TEST-CLI-CONNECTION-UNKNOWN-OUTCOME-KEEPS-OPERATION',
    },
    {
      file: '__tests__/installation-result.test.ts',
      id: 'TEST-CLI-CONNECTION-NOT-STARTED-NEEDS-REFUSAL',
    },
    {
      file: '__tests__/reasons.test.ts',
      id: 'TEST-CLI-CONNECTION-RECORDED-NOTHING-CLOSED-LIST',
    },
    {
      file: '../commands/__tests__/passed-on-refusal.test.ts',
      id: 'TEST-CLI-CONNECTION-PASSED-ON-REFUSAL-MAY-HAVE-RUN',
    },
    {
      file: '../commands/__tests__/call.test.ts',
      id: 'TEST-CLI-CALL-NOT-SENT',
    },
    {
      file: '__tests__/errors.test.ts',
      id: 'TEST-CLI-CONNECTION-READ-CAN-BE-RUN-AGAIN',
    },
    {
      file: '../lib/__tests__/provision-instance.test.ts',
      id: 'TEST-CLI-INSTANCE-CREATE-KEEPS-ITS-OPERATION',
    },
    {
      file: '__tests__/installation-result.test.ts',
      id: 'TEST-CLI-CONNECTION-RAN-NOTHING-IS-NOT-RECORDED-NOTHING',
    },
    {
      file: '__tests__/installation-result.test.ts',
      id: 'TEST-CLI-CONNECTION-UNKNOWN-OUTCOME-ADVISES-NO-NEW-INSTALL',
    },
    {
      file: '../commands/domain/__tests__/install.test.ts',
      id: 'TEST-CLI-CONNECTION-UNKNOWN-OUTCOME-FOLLOWS-EXECUTION',
    },
    {
      file: '../commands/__tests__/call.test.ts',
      id: 'TEST-CLI-CALL-KEEPS-STARTED-EXECUTION',
    },
  ],
})
