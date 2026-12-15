# Actions

The Schema owns each callable's input, output, receiver, `auth` mode and `policy`; an Action or a
Workflow is its handler.

## Action, Workflow or no callable

An Action reads, then makes at most one effect, last (`FNC-ONE-EFFECT`). An effect is a Mutation,
or a state-changing Integration, dependency or Kernel call; a Query or a call that changes nothing
is an observation.

| The callable | Write |
| --- | --- |
| Reads, then makes one effect or none | An Action |
| Makes two or more effects that cannot commit together, or waits | A durable Workflow (`workflows.md`) |
| Only reads what its caller may read | No callable: define the Query (Read-only Actions) |

- Prefer an Action: it answers in one request. A durable Workflow pays a request per Step and its
  caller follows an Execution. Writes that can commit together are one Mutation, so one Action.
- Reads never make a Workflow, also when a user waits on screen.

## Read-only Actions

Avoid them: a client reads the graph under its own authority (a View's Query hooks, `views.md`;
`astrale query`; a Client's `runQuery`; another Domain's own Query), and the Kernel decides each
reader's rows by its Class rules. A read-only callable adds a request, a Policy and a contract for
nothing.

The exception is a deliberate disclosure: the caller learns something it may not read itself (a
slot taken, a count or a status over records it may not see, a public summary). The Action reads
`{ as: 'executor' }` and returns only what the caller may learn, never the rows; its name and
contract state what it discloses:

```ts
// schema: Project.health takes the business day from its caller, as a date
//   input: z.object({ today: z.string().meta({ 'x-astrale-value-kind': 'date' }) })
// and Issue declares `dueOn: property(schema.values.date)`

// queries/project/project-health.ts — counts, never rows
type Health = { readonly project: NodeId; readonly today: string } // today: a date, YYYY-MM-DD

export const projectHealth = defineQuery<typeof schema>()('issues.project.health', {
  build: (input: Health, d) => ({
    open: d.Issue.where((i) => [i.project.is(input.project), i.status.eq('open')]).count({
      upTo: 1_000,
    }),
    overdue: d.Issue.where((i) => [
      i.project.is(input.project),
      i.status.eq('open'),
      i.dueOn.lt(input.today),
    ]).count({ upTo: 1_000 }),
  }),
  output: ({ open, overdue }) => ({ open: open.count, overdue: overdue.count, more: open.more }),
})

// functions/project/read-project-health.ts — discloses counts over issues the caller may not read
export const readProjectHealth = defineAction<typeof schema>()('Project.health', async ({ self, input, query }) =>
  query(projectHealth, { project: self, today: input.today }, { as: 'executor' }),
)
```

`dueOn.lt(today)` compares two dates in their text order, which is chronological. The business day
comes from the input (the caller's day), or from one named function computing it in the business
time zone (`businessDay(at, 'Europe/Paris')`, from the parts of `Intl.DateTimeFormat` with that
`timeZone`); never a slice of an ISO UTC text, which is still yesterday in Paris before 01:00.

Check the model first: when the caller should see the records, a `read` rule grants them
(`policies.md`); when a narrow part of them is public, model that part as data the caller may read.

## Layout

- `functions/` holds Actions and Workflows, one per owner file, registered as one exact `functions`
  collection: no parallel handler registry or path dispatch.
- `queries/` and `mutations/` hold one Query or Mutation per owner file; `rules/` holds pure business
  Rules. Group them in business submodules behind curated facades, never a generic repository or
  decoder layer.
- Files are named by intent (`read-project.ts`, `list-project-issues.ts`, `archive-project.ts`),
  never `record.ts`, `get.ts` or a catch-all `queries.ts`.
- The aggregate Schema is imported as a type; error, value and StateMachine facades supply runtime
  values.
- A Rule takes observations and returns a decision: no steps, no injected dependencies, no
  authorization. A fact that must still hold at commit is also a guard (`mutations.md`).

## The handler

`defineAction<typeof schema>()(address, { errors }?, handler)` binds the handler to the callable at
`address` (`'Issue.reassign'`, or a static Function's name). The handler receives:

| Field | What it is |
| --- | --- |
| `input` | The admitted input; the SDK validated it and validates the output. On a binary-input Function, the metadata |
| `body` | On a binary-input Function: `{ body: ReadableStream<Uint8Array>, length }`, single-consumer (Streams and bytes) |
| `self` | The receiver's `NodeId`, on an instance Method |
| `caller` | The incoming call: `identity` is the caller, `principal` the executor (`authority.md`) |
| `query`, `mutate` | Query and Mutation calls, each naming its authority with `{ as }` (`queries.md`, `mutations.md`) |
| `call` | Calls a callable by handle or Path, naming its authority with `{ as }` (Calling other callables) |
| `upload`, `download` | Stores bytes as a file object; reads a blob Property or a received file, each with `{ as }` (`files.md`) |
| `kernel`, `graph` | Kernel syscalls and graph operations, as the executor; `.caller` and `.executor` select |
| `dependencies` | Exact dependency callables, `.caller.invoke` or `.executor.invoke` |
| `integrations` | The declared Integration clients (`integrations.md`) |
| `error` | Raises a declared error: `throw error(code, details)` |
| `execution` | The invocation's `signal`, `deadline`, `idempotencyKey`, `background`, `sleep` |
| `domain` | The Domain of the running build |

- The SDK validated the input and the Kernel admitted the caller: never re-validate, re-check rights
  or invent defaults.
- Public inputs and outputs reference records by id: the input declares `nodeId()`, and
  `NodeId(input.person)` types it for a Query or a Mutation. A `Path` only where the developer asks
  for one or a called API requires it, converted at that boundary.
- A definition is named by its resolved handle or reference, never by a rebuilt locator string.
- Calls go through the SDK's executors and bindings, never hand-built endpoints, tokens or routing
  (`debugging.md` diagnoses transport).

## Composed example

The Schema declares `Issue.reassign({ person })`, answering `{ changed }`, with its `policy`. One
read, then one Mutation:

```ts
// queries/issue/read-assignee.ts
import type { NodeId } from '@astrale-os/sdk/graph/node'
import { defineQuery } from '@astrale-os/sdk/query'
import type { schema } from '#schema'

export const readAssignee = defineQuery<typeof schema>()('issues.issue.assignee', {
  build: (issue: NodeId, d) => d.Issue.with((i) => ({ assignee: i.assignee.ref().find() })).get(issue),
  output: (row) => row.assignee?.id,
})

// functions/issue/reassign-issue.ts
import { defineAction } from '@astrale-os/sdk/action'
import { NodeId } from '@astrale-os/sdk/graph/node'
import type { schema } from '#schema'
import { reassignIssue } from '#mutations/issue'
import { readAssignee } from '#queries/issue'

export const reassign = defineAction<typeof schema>()(
  'Issue.reassign',
  { errors: { ...reassignIssue.errors } },
  async ({ self, input, query, mutate }) => {
    const person = NodeId(input.person)
    const current = await query(readAssignee, self, { as: 'executor' })
    if (current === person) return { changed: false }
    await mutate(reassignIssue, { issue: self, from: current, to: person }, { as: 'executor' })
    return { changed: true }
  },
)
```

- Both calls are `executor`: the Domain owns `Issue`, and the `policy` already decided the user.
- The read and the Mutation are two snapshots. A reassignment between them makes the Mutation's
  delete of the old Edge, or the at-most-one cardinality, refuse it: the Mutation keeps the change
  correct, not the read.

## Streams and bytes

| Output declared (`schema.md`) | The handler returns |
| --- | --- |
| a value schema | the value |
| `output.stream(item)` | an `AsyncIterable` of items: `async () => items()`, `items` an `async function*`; the handler itself is never a generator |
| `output.binary()`, buffered | `{ body: Uint8Array, mediaType, status?, headers? }` |
| `output.binary()`, streamed | `{ body: AsyncIterable<Uint8Array>, mediaType, length?, delivery?: { maximumDurationMs, idleTimeoutMs }, status?, headers? }` |

- A buffered body is replayable under idempotency; a streamed one is not, and holds its resources
  until delivered or cancelled. A declared `length` is exact: delivery aborts on a mismatch.
- A provider's bytes pass through as they arrive: never collected, never turned into stream items,
  with only the headers the Integration admits.
- Binary input: the body was admitted against `maximumBytes` before the handler runs (else
  `LIMIT_EXCEEDED`). Read it once, through its end; never `tee()` it or read it before handing it
  on. `upload(body, { as: 'executor', mediaType })` takes it unread and streams it to the Kernel
  (`blob.writer`, `policies.md`); the upload is one attempt, never retried.
- A file a caller sends arrives at a `file()` input field as an upload receipt, never as bytes: the
  handler gets a file object (`text()`, `bytes()`, `stream()`) and attaches it to a blob Property of
  its own Class as the Domain (`mutate(..., { as: 'executor' })`). A receipt serves whoever presents
  it until it expires (`files.md`).
- A file the Domain stores belongs in a `file()` field, attached by one Mutation (`files.md`). A
  binary-input Function that keeps its body anyway is an Action, never a Workflow (a durable
  callable takes no binary input): `upload(body, { as: 'executor', mediaType })` answers a file
  object, then one Mutation attaches it as it is, as the Domain, in the same invocation (receipts
  expire). Until attached, nothing holds the upload: after a failure it only counts
  against the Kernel quota until the Host's collection removes it, and the caller sends the body
  again.

## Expected errors

```ts
// schema/modules/issue/errors/assignee-at-capacity.ts
import { error } from '@astrale-os/sdk/schema/errors'
import { z } from 'zod'

export const assigneeAtCapacity = error({
  family: 'CONFLICT',
  message: 'The person already has the maximum number of open issues.',
  details: z.strictObject({ person: z.string() }),
})
```

- A reusable error lives under the owning Schema module's `errors/`. Declaring it there installs no
  Schema member and no generated-client alternative.
- A callable registers every error it may raise under a stable code: its own and those of the
  Queries and Mutations it calls (`{ errors: { ...reassignIssue.errors } }`). The declaration owns
  the safe message and the details contract; the registration key is the code.
- Map only the failures the business expects. A dependency's structured failure passes as it is;
  an unexpected exception is a defect, never invalid input or an error-shaped success.

## Calling other callables

`call` calls one callable under the authority `as` names (`authority.md`):

| Form | Callee | Answers |
| --- | --- | --- |
| `call(handle, input, { as })` | A Function or a static Method | Its output |
| `call(handle, node, input, { as })` | An instance Method, on `node` | Its output |
| `call(handle, metadata, { as, body })` | A binary-input Function, its bytes in `body` | Its output |
| `call(path, input, { as })` | Any callable, by Path | `unknown` |

```ts
const { directory } = domain.dependencies
const person = await call(directory.functions.lookup, { email }, { as: 'caller' })
await call(directory.classes.Employee.methods.rename, employee, { name }, { as: 'executor' })
```

- A handle is the resolved callable of the Domain or of a declared dependency, from `domain`:
  `domain.functions.f`, `domain.dependencies.<alias>.functions.f`, or
  `domain.dependencies.<alias>.classes.C.methods.m` (a static Method under `C.static.methods`).
  Input and output are typed: a durable callable answers `ExecutionRef<Output>`, a stream output an
  `AsyncIterable`.
- Options: `timeoutMs`; `idempotencyKey`, for a durable callable only, naming the Execution it
  starts; `body`, for a binary-input Function. Input is always explicit, `null` included.
- A refused call throws its `ResponseError`; the callee's declared error is its `reason`.
- The release declares a `call` scope on each dependency callable (`policies.md`); choosing and
  declaring the dependency: `domains.md`.
- A Path (`'/:billing.example:function.charge'`) reaches a Kernel syscall or an undeclared origin
  and answers `unknown`: validate it before use. The linter warns (`FNC-PATH-DECLARED`) on a literal
  Path whose origin the Domain does not declare: declare the dependency and call it by handle.
- `dependencies.<alias>.caller.invoke((dep) => dep.functions.send, input)` and `.executor.invoke(…)`
  call the same callables through a selector, with the same types and options.
- Through the Kernel, the call takes a reference: `reference(directory,
  directory.functions.lookup)` with `directory = domain.dependencies.directory` and `reference`
  from `@astrale-os/sdk/client/session`, then `kernel.caller.invoke(lookup, input)` or
  `kernel.executor.invoke(…)`. A reference keeps the full callable key and declaring revision: no
  `expect` or `schemaExpectation` option. An instance reference requires the exact declaring Class,
  not a descendant. A raw instance path uses the entire key,
  `@id::files.example:class.Resource.method.rename`; its revision is optional.
- A Provider calls through its invocation-scoped typed `invoke`; Integrations: `integrations.md`.
- Never import a foreign handler. Two Domains' writes are two effects, never atomic together.

## Native HTTP routes

Top-level `routes/` is only for a native wire surface: a webhook, a passthrough, a compatibility
API. A route maps an HTTP method and path, the receiver, headers or body and credentials to an
admitted callable; the behavior stays in `functions/`, and `domain.ts` composes the route
collection.

```ts
// routes/document/download-document-route.ts
import { route } from '@astrale-os/sdk/domain'
import { downloadDocument } from '#functions/document'

export const downloadDocumentRoute = route(downloadDocument, {
  name: 'download-document',
  path: '/documents/{documentId}/download',
  method: 'GET',
  receiver: 'documentId',
})
```

## Abstract Methods

A Method declared `abstract: true` on a concrete Class needs a handler like any executable Method,
and each descendant declares its own: there is no handler fallback.
A missing handler rejects the Runtime before it can serve calls.

## Pitfalls

- **Two effects in an Action.** A second Mutation, Integration write or dependency write makes a
  Workflow; two writes that can commit together are one Mutation.
- **A read as a guard.** The Action's read and its Mutation see different states: a condition that
  must hold at commit is a guard in the Mutation.
- **Success before the commit.** Answer only after `mutate` resolves; on an unknown outcome, observe
  before retrying (`mutations.md`).
- **Reads in a loop.** One Query with relations or `id.in` replaces a read per row
  (`performance.md`).
- **Executor reads returned whole.** Rows read as `executor` and returned to the caller disclose
  them; return what the caller may learn.
- **A `caller` write on the Domain's own Class.** No write slot admits the user: write as
  `executor` (`policies.md`, Class Policies).
