# CLI connection architecture

The private `connection` module owns one scoped bridge from existing CLI flags and local identity
state to the public Kernel Client. It selects the exact source Kernel URL and issuer, either omits
credentials for an explicit anonymous selection or resolves fresh source-Kernel authority for each
Call, binds Graph and Auth helpers, and closes every owned Client resource when the command action
terminates.

A key identity signs the `(iss, sub)` its registration holds for the exact source Kernel issuer,
else its own issuer. One left with only the unconfigured CLI issuer, whose reserved `.invalid` name
no Kernel can resolve, is refused before any request, naming the Kernel whose registration it lacks.
An identity that signs as the target Kernel itself is out of date once that Kernel no longer
publishes its key. The CLI looks only after the Kernel refused it, so a command that succeeds pays
nothing.

When a target also names an exact Domain issuer, or the origin of an installed Domain, the connection
owner obtains a Domain token through the Kernel Client's `session.exchange(issuer)`, which runs the
`whoami -> delegate -> issuer exchange` journey and admits the Domain response. The
connection owner keeps only what outlives one Client call: the persisted cache, the command-timeout
lifetime rules, retry of a delegation whose outcome is unknown, and the mapping of each Client
`ExchangeError` failure reason to a stable CLI error code. The resulting Domain token crosses into
ClientSession as an opaque credential; connection does not authorize Domain operations. Its carried
Grant must be exactly the caller proof. Fresh or cached credentials that add Domain self or any
other authority are rejected rather than forwarded to the Kernel.

```mermaid
flowchart LR
  F[CLI flags and local state] --> T[Connection target]
  T --> H[ClientSession]
  C[CLI credential sources] --> R[SessionAuth]
  R --> H
  H --> G[GraphApi]
  H --> A[AuthApi]
  H --> X[Command action]
  G --> X
  A --> X
```

ClientSession owns source admission, Publication discovery, redirect witnessing, route caching, transport
selection, and the single safe stale-route recovery. The CLI does not reproduce those rules or
discover destination identity. `SessionAuth.resolve(call, signal)` returns source-Kernel authority and
ClientSession supplies an audience-free Delegate with omitted attenuation, preserving the exact
current Grant for routing. Connection itself persists no credential or route; the separate state
owner persists exchanged source credentials and the separate Kernel Client route artifact. Stable
issuer and subject metadata from the selected persisted IdP identity may select only an exact,
cryptographically admitted exchange entry before source-token refresh. Missing, unreadable, or
mismatched metadata falls through to ordinary source resolution. Cache misses alone resolve the
registered Kernel User and perform delegation plus Domain exchange.
`get`, `query` and `mutate` present the selected identity on every target, bounded by its own rules
and by no Domain's: they never exchange at a target's Domain issuer, the Admin's included, so a read
sees what the identity's own rules admit rather than what the Domain's authority leaves of it.
An Astrale-managed Instance derives no exchange Domain from its route: its users act for themselves.
A bookmark that names an explicit exact Domain issuer is exchanged there by the commands that act
through the target's Domain, managed or not; re-run `astrale instance use <domain>` to drop it from a
managed bookmark.
The bookmark registry carries a format label (`version`); every bookmark write rewrites the whole
registry with the label. In every registry, labelled or unlabelled, every `domainIssuer` is the
user's and is preserved on read.
A callable of an installed Domain, the Shell's included, exchanges at the issuer the source Kernel's
pin names for its origin. The pin is read with `schema.inspect` through the same Client Session that
already authenticates the selected identity for `whoami` and `delegate`, so no issuer is needed
before the Kernel is reached. The state owner's installation cache remembers what the pin named per
source Kernel and origin, so a later command exchanges at the remembered issuer, or selects the
Domain credential persisted under it before source-token refresh, without reading the pin again.
That credential is confirmed with a read-only `whoami` first; one the Kernel refuses with 2002 is
deleted from the cache, so no later command selects it again.
The Shell is reinstalled from immutable deployments with a consented issuer change, within the same
installation, so the remembered issuer is healed rather than trusted. A stale one fails closed: the
retired issuer no longer serves an exchange, or the Kernel rejects with 2002 the credential it
issued once it no longer accepts the previous issuer. Any failure of a command that relied on the
remembered issuer forgets it, so the next command reads the new pin and exchanges
there: after a reinstall, the first command of each user that presents a credential exchanged at the
old issuer outside the Kernel's acceptance window fails once, and its retry succeeds. A command that
read the pin itself keeps the record when it fails.
A session observes no reinstall after it chose its issuer. A command that already presented its
credential keeps it: if a reinstall lands during the command, its later Kernel calls are refused with
2002 once the Kernel no longer accepts the previous issuer, and the next command reads the new pin.
Whether the remembered issuer is forgotten follows the Kernel's verdict, not how the command ends.
The Client reports no call outcome to the credential it resolved, so the connection lifecycle hands
the action a context whose Kernel calls (the Session's own calls and its Schema, Graph, Auth and
content capabilities) report a 2002 to the installed issuer before the failure reaches the action:
a command that recovers from its calls' failures, such as the Studio's per-Class queries, still
forgets a remembered issuer the Kernel refused. Connection does not replay a call the Kernel refused.
An exchange that fails as a moved issuer would (the issuer no longer serves discovery or exchange,
or the Domain refuses with 2002) makes the session read the pin once more and, only when the pin
now names another issuer, exchange there once; when the pin cannot be read again, the exchange
failure and the issuer the session holds stand. A pin the Kernel refuses to read (the Domain is
absent or not ready, 1003 with `SCHEMA_NOT_FOUND` or `SCHEMA_NOT_READY`; the caller may not read it;
or the Kernel does not serve the read) or answers with invalid evidence fails with
`TOKEN_EXCHANGE_ISSUER_UNRESOLVED` naming its cause; any other read failure, a 1003 against the
read's own input included, keeps its own classification, as the source caller's first Kernel call
always reported it. There is no fallback issuer, and a Domain the Kernel hosts keeps the caller.
A command can also run on the Admin kernel (`call --admin [<bookmark>]` or `--admin-url <url>`):
the target is resolved exactly as for Admin Domain operations, and only the source Kernel changes.
A callable credential still selects the callable's declaring Domain from that kernel's
installation, so a Services Method hosted there is exchanged at Services and an Admin Method at
Admin; the Admin Domain issuer a direct Admin URL carries is part of the target, not a fallback.
A callable command needs the issuer of its declaring Domain before it can exchange. The state owner
remembers that installation fact per source Kernel and origin, so only the first command reads the
installed Publication through a discovery Session. The remembered issuer is not authority: a stale
issuer yields a credential the Kernel rejects, and any failure of a command that relied on it
forgets the entry so the next command reads the installation again. A Domain reinstalled from an
immutable deployment heals the same way as the Shell.
Exchange and destination-carrier authority cover the selected command timeout plus one bounded
receipt margin, never outlive the current source credential, and retain the existing one-minute
floor for short commands. A cached or freshly exchanged credential that cannot cover that lifetime
is refreshed or rejected before destination dispatch, so a long durable mutation does not first
discover expired callback authority after its provider effect commits.

Every ClientSession receives the CLI-owned `state/session-routes` representation capability. Kernel
Client still owns route keying, admission, expiry, and one safe stale/miss recovery; Connection does
not reproduce routing or add an Admin-only bypass.

Every ClientSession also pools its HTTP Clients through `resend`. An invocation refused with a
Protocol retry delay (`SERVER_DRAINING`, `CAPACITY_EXHAUSTED`, `INSTANCE_MAINTENANCE`) is sent again
after that delay when the refusal proves that nothing of it ran, while the next attempt can still end
within the request timeout, so a command outlives a Host upgrade that keeps its Instance closed for
less than `--timeout`. A refusal proves it when the hop that answered declared, in the undispatched
response field, that it dispatched nothing, whichever address answered. Without that field, who
answered decides. The Kernel runs no Function of a Domain served elsewhere, so its refusal does. A
Domain's address can answer with the refusal one of its Functions met after it wrote, so its refusal
does not, and surfaces at once. A call that carries its own request id and is found by it, an issue
report, may be sent again without that proof: its command does it, not `resend`, as a command that
only reads does.
The Kernel Client has the same rule for that field. The CLI keeps its own beneath it because the
Client never sends again what the Kernel refuses without declaring it, and gives up once less than a
whole Host hold is left of the deadline, which a short `--timeout` is from the start.
A refusal of the Kernel can follow the record of an Execution whose own answer it lost, and some
released Kernels declare one of those undispatched. So what ends a request sent to it again says
nothing of the sends before it, unless each was declared and the command knows that it calls a plain
Function of a Domain on its own server, for which the Kernel records nothing. `reasons` decides that
in one place, `declarationProves`. Sent again it is the same request: an
install under its operation starts once.
Transport failures whose outcome is unknown and OUTCOME_UNKNOWN are never resent; streaming and
binary calls keep the Session's own Client.

`reasons` alone decides what a failure says of a request that can change something: it never left,
it was refused, it may have had its effect, or it started. The last two never read as "not started":
the refused state is a type only that module makes. An install or uninstall that may have started is
sent again under its own operation, as the saved request `commands/domain/saved-operation` keeps, or
followed by the Execution an unknown outcome names. Where a code leaves the outcome unknown, what
proves that an install or uninstall call recorded nothing is a closed list `reasons` holds, each
entry there on a rule the Kernel holds; a cause outside it, one this CLI does not know included,
leaves the outcome unknown. A refusal its code alone shows proves less: nothing ran, but an
Execution no run follows may be recorded, so nothing is said of it or of the operation. The next
steps written for a refusal are those of a request that ended: while the outcome is unknown its
cause is named without them. When the Kernel says that a call started nothing but its operation may
have been sent before, only that earlier send is said to be able to have; `effect` carries what any
other command knows of the call it sent. A refusal that a Function of a Domain can have passed on is
worded there once for every command, also one that said nothing of its call: a command adds only what
it knows beyond that, such as the operation of a creation or that repeating the call is safe.

`outcome` alone waits for the end of an Execution, for a result read, a waited call, an install and
an uninstall. The Kernel holds a wait only on a run: while a recorded Execution has none yet, it
answers at once, with the answer it gives of one that runs. A read that ends early is therefore sent
again until the wait the command asked for passed, and what a person then reads comes from the state
of the Execution: it runs, or it is recorded and has not started. That status is read in the time an
answer may take, never longer, and a Kernel that does not answer it leaves the state unknown. An
install or uninstall reads its status through the Client, which sends a silent read again for
minutes: without `--timeout`, `outcome` gives the attempts of one read a time to share, its wait
included, and room to ask a lost answer again. The
`replayed` marker of an answer says that the Execution was recorded before, not that it ran.

`--root` opens the Session as the Instance's root. `root` alone obtains that authority: it asks Admin
for the token, as the person `--as` names, else the signed-in account
the Instance's bookmark names, else the account a command without `--as` uses on Admin. Admin checks that person's rights at
every token and issues it for at most 300 seconds. A person's WorkOS sign-in asks `POST
/v1/root-token` at the Admin Domain issuer's origin, which alone receives it: no redirect is followed.
Another account, an Admin that does not serve that route (404), and Admin's own Instance, which
operators administer and nobody owns, use `Instance.retrieveRootToken`; any other refusal stands and
names the account that asked. That route finds the Instance by its address. The Method needs its id,
which the state owner remembers per Admin and Kernel: the id is a hint, never authority, so only the
first command looks the Instance up in Admin. A refusal is explained by that same lookup, and when it
finds another Instance than the one remembered, the token is asked once more, for that one. The
connection to the target opens while Admin answers; nothing is sent on it before the token is checked. The token is presented only after its answer,
issuer and audience name the exact target Kernel and its expiry is the announced one. It is shared by
the Sessions of one process and asked again once it no longer covers the next request, so a request
that needs more than a fresh token lives is refused, as is one a fresh token fails to cover because
this machine's clock is ahead, which the refusal says. No private key, root token, credential exchanged
from it or route learned with it is written anywhere: the Session gets no route store and its
exchange cache is held in memory. From there root is a source identity like any other: a callable
exchanges at its Domain's issuer and an Execution receipt is read in the context it records. A
failure met in Admin is a CLI failure of its own, `ROOT_ACCESS_REFUSED`, never read as the Instance
refusing the call nor as an unknown outcome of it. `--root` excludes `--creds` and `--anonymous`,
and has no meaning on Admin, where it is refused. An identity an earlier CLI saved as `<slug>-root`
still signs with its own key, while the Kernel accepts it.

`--anonymous` deliberately suppresses ambient and bookmark-default identities by omitting the
`SessionAuth` capability. It cannot be combined with `--as`, `--root` or `--creds`; contradictory selections fail
before local identity state or a connection is opened. Public and optional callables can then
observe a genuinely anonymous caller, while required callables reject the request at the Kernel.

The target, timeout, and optional CA file are resolved before constructing the session. The CA file
customizes only the Fetch capability passed to Client. `withClientSession` and
`withAdminClientSession` are terminal lifecycle boundaries: success, failure, and cancellation all
close both the Client Session and its direct source-Auth client.

The command boundary projects typed Client failure identity, transport context, phase, and
invocation-only delivery evidence without inspecting a private cause message. Unknown native
failures become one honest unexpected diagnostic; their bounded cause graph is visible only under
explicit debug output. Every admitted Kernel reason remains available in machine output, while
human repair details require a bounded public Function issue, exact Query reason variant or the
published details of a Schema refusal. A refusal is read from its code and details, never from its
message, and a next step is given only for a cause they identify.
