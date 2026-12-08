# Studio shared contract boundaries

Client and server import each definition from its one semantic owner:

- `schema.ts` owns the render IR and all schema/anatomy introspection results.
- `project.ts` owns persisted and Project-facing state, including the sole
  `LayoutState` definition.
- `agent.ts` owns the harness-neutral agent protocol and harness configuration.
- `runtime.ts` owns Studio runtime configuration, SSE events, and CLI staleness.
- `versions.ts` owns the Project level: Publications, change reports, dependency
  compatibility, the registry's Domains, and Publish. It depends on `schema.ts` only.
- `release.ts` owns what a Domain's release serves and needs, as read for a Publication or
  a Domain installed on an instance. It depends on nothing.
- `source.ts` owns where a Domain is read from: Build (the Project's code) or Live (one
  instance, as one reader), and how a read names it in its query.
- `live.ts` owns Live reads of an instance's graph and whom they read as (`LiveReader`).
- `folder.ts` owns the Project's folder: the one the Studio reads, and the ones it read
  lately. It depends on nothing.
- `repositories.ts` owns the Project's git repositories: how each stands against its
  remote's default branch, what needs the person, and the agent's resolution. It depends on
  nothing.
- `scenarios.ts` owns a dataset's Scenarios, as written below `.domain-studio/` and as
  their route writes them. It depends on nothing.
- `dependencies.ts` owns a Domain's dependency state and the install runs that bring it in
  line. It depends on nothing.
- `launch.ts` owns the embedding contract: the launch token and generation, the events on stdout,
  the server's reports to `astrale studio`, `/api/launch`, the bootstrap and session headers and
  the exit status of `astrale studio`. It depends on nothing.
- `address.ts` owns a link into the Studio as one is written from outside it (`astrale studio
  --at`): the place in words, the lenses, and the address path the client's router reads. It
  depends on nothing.
- `../schema/identity.ts` owns pure canonical reference/key identity helpers.

Allowed dependency direction is identity, dependencies → schema → workspace → agent → runtime.
Shared contracts never import server or client implementations.
