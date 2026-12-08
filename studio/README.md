# Domain Studio

Domain Studio is a local web application for reading and changing Astrale Domains. It reads a
Project's Domains from their sources, and any published version of a Domain from the registry,
and draws each one at three levels through four lenses. A comment or a question can be attached
to anything it draws; a local Claude Code or Codex agent, run under your own login, reads those
threads, edits the Domain on disk and answers in place.

- The HTTP server binds loopback only, and answers only the Studio's own page (`server/api/guard.ts`,
  before every route: API, events, page). `Host` is `localhost`, `127.0.0.1` or `[::1]` at the
  server's port (plus a non-wildcard bound host, plus the Vite dev host under `--dev`), and an
  `Origin`, when present, is exactly `http://` one of those. `Sec-Fetch-Site`, when present, is
  `same-origin` or `none` (under `--dev` also `same-site` from the Vite origin); anything else is
  refused (403) on every method. A client with neither header passes on `Host` alone. A Studio
  launched with `--embedded` answers its reported origin alone, and besides only the app that
  started it and the pages it loaded (see [Embedding](#embedding)).
- What a Domain id names is read in one place (`domainAddressOf` in
  `shared/contracts/project.ts`): a Project Domain, the Kernel, a Publication, or nothing. A
  Publication and the Kernel are read-only everywhere in the Studio; the server refuses their
  writes in one place (403), all but the reader's own arrangement, and every request to an id that
  names nothing (404). A Publication is arranged only once this Studio has opened it: the write
  asks the registry nothing.
- Every body a route reads is bounded (`REQUEST_LIMITS`, beside `LAYOUT_LIMITS`): a JSON body at
  4 MiB, an upload at 32 MiB; past it the request is refused (413) and changes nothing.
- Reading a Schema never rewrites it. The Studio writes its own state under `.domain-studio/`
  and the Studio home, the `.env.dev` / `.env.prod` files its environment editor saves, and the
  source tree of a Domain it creates. An agent edits sources and runs commands at the access
  level you choose.
- The Studio's Publish runs only after a fresh change report, and never on a Studio started with
  `ASTRALE_STUDIO_PUBLISH=off`. That switch covers the Studio's Publish route only: an agent runs
  commands with your own access and CLI sign-in, and can publish whatever the switch says.

The Studio lives in the CLI repository (`cli/studio`) and is launched by `astrale studio`.

## Run

```bash
astrale studio                 # start the Studio on the current directory and print its URL
astrale studio --open          # …and open it in a browser
astrale studio ./my-domain     # a Project, a Domain directory or an astrale.config.ts
astrale studio --harness codex # lock this process to one agent harness
astrale studio --install       # install Domain dependencies that are missing or out of date first
astrale studio --port 4400     # an exact port: used as given, or an error if busy
astrale studio --json          # a descriptor on stdout once ready, progress on stderr
astrale studio --background    # start it detached, print its URL once ready, and exit
astrale studio --background --at crm/class/Customer   # the same, printing a link to one Class
astrale studio status          # the Studios running on this machine, one line each
astrale studio stop            # stop the Studio of the Project here (--all: every one)
astrale studio --embedded      # started by an app: see Embedding
```

Without a path, in a folder that holds no Project, the Studio starts with none and offers to open
one.

Without `--port`, the Studio binds the first free loopback port in 4319–4338. It serves the
prebuilt client embedded in the standalone executable, whose Bun 1.4 runtime it also uses: an end
user installs neither Bun nor Node. `--dev` is the live-edit loop for working on the Studio itself
(see [Run from source](#run-from-source)).

A Domain is found through the default-exported `defineProject` of its `astrale.config.ts`, read
statically: no adapter or runtime code runs. The Studio follows the Project's `domain` binding to
its `defineDomain` module, then that module's `schema` binding to the authored Schema. Datasets
come from `tests: tests({ datasets: [...] })`, Environments from `environments`. Local bindings
and SDK import aliases are followed; dynamically constructed values are not. A Domain is read
through the SDK it installs, and only once its dependencies are installed as its lockfile pins
(see [Dependencies](#dependencies)); until then, the Studio says what they need in place of
its canvas.

### In the background

`--background` starts the Studio detached and returns once it is ready: it prints the URL on one
line, or with `--json` `{ url, project, pid, started }`, and exits 0. A Project has one such
Studio. When one already runs for it, whether a terminal or another `--background` started it,
the command waits until that one is ready and prints its URL (`started: false`). Two commands at
once start one Studio. The desktop app's Studio opens in the app alone, so beside it `--background`
starts a browser Studio and says so on stderr. A launch that fails exits with its own status
(below), its error on stderr. `--port`, `--dev`, `--harness` and `--install` apply when the
command starts a Studio. The Studio writes its output to
`$ASTRALE_HOME/studio/running/<launch>.log`. With `--at <place>` it prints a link to that place of
the Studio rather than its URL (`--json`: `link` beside `url`), the way `astrale studio --at`
prints and opens one in the foreground; see [Addresses](#addresses).

`astrale studio status` lists the Studios running on the machine, one line each and nothing else:

```text
<project>  <url | desktop app>  <state>  <mode>[ <instance>[ as <identity>]][ · behind: <origins>]
```

`<project>` is the open Project's folder name, `-` while none is open. `<state>` is `starting`,
`indexing`, `ready` or `error: <reason>`. `<mode>` is what the page shows: `build`, `live`, or
`unknown` until a page says. In Live it is followed by the instance, the identity the page views it
as when it is not the signed-in one, and the origins of the Project's Domains the instance runs
behind their code, to install or redeploy (`behind: unknown` while the page cannot tell; nothing
when none is). `--json` prints `{ "studios": [ … ] }`, each Studio with `project` (the full path),
`url` (null for the desktop app's), `owner` (`terminal`, `agent` for `--background`, or
`desktop`), `state`, `error` (in the error state only), `mode`, `pid` and `startedAt`; in Live also
`instance` (null when none is chosen), `viewAs` (when set) and `behind` (null when unknown).

The page says what it shows on `POST /api/launch/shown` when it changes and each time it comes to
the front, and the Studio shows what the page last in front said, of those with the events stream
open (`server/launch/pages.ts`).

`astrale studio stop [path]` stops the Studios of a Project that a terminal or `--background`
started. The desktop app's Studio ends with the app, and is never stopped. A Studio with an agent
turn or a Publish under way is left running, and the command fails (`STUDIO_BUSY`), unless
`--force`. `--all` stops every Studio a terminal or `--background` started.

Each `astrale studio` records its Studio in `$ASTRALE_HOME/studio/running/<pid>.json`. Only that
process writes the record, always whole, and it removes the record when it exits. A record whose
process is gone, or whose pid now names a process started after the record, is dropped by the next
read. A folder named `status` or `stop` is opened as `astrale studio ./status`.

### Exit status

Every run of `astrale studio` ends with one of these statuses (`STUDIO_EXIT`). A failure names its
`code`: on stderr, as the `error` field of the JSON that `--json` prints there, and under
`--embedded` in the `error` event.

| status | meaning |
| ------ | ------- |
| 0      | stopped because its app went away (`--embedded`) |
| 1      | failed: did not start (`STUDIO_START_FAILED`, `STUDIO_CONTRACT_MISMATCH`, a server that did not prove itself), broke the channel's contract (`STUDIO_PROTOCOL`), timed out (`STUDIO_TIMEOUT`), or the server stopped on its own (`STUDIO_SERVER_EXITED`). An option `astrale studio` does not take also exits 1, as with every command (`USAGE_ERROR`); under `--embedded` it exits 2 |
| 2      | the flags do not go together, an argument is not one, or the launch generation is not one (`INVALID_FLAG`) |
| 3      | the port asked for is taken, or none of the range is free (`STUDIO_PORT_BUSY`) |
| 4      | the folder named does not exist (`FILE_NOT_FOUND`), or holds no Project (`STUDIO_NO_PROJECT`) |
| 5      | `--embedded` without a token line on stdin within 10 s, or a token that is not one (`STUDIO_TOKEN_MISSING`) |
| 130    | stopped by SIGINT (Ctrl-C) |
| 143    | stopped by SIGTERM |

## Embedding

An app that shows the Studio in its own window (a desktop shell above all) starts
`astrale studio --embedded`, reads its events from stdout, and loads the page in a webview. This
is the contract it builds against. Its version is `STUDIO_CONTRACT` (now `4`), on `hello`, on
`ready` and on `/api/launch`; a change that an app built against an earlier version would misread
raises it. The definitions are in `shared/contracts/launch.ts`; the server keeps its half in
`server/launch/` (start-up and shutdown, the token's gate, the parent link, the report channel)
and the CLI the other in `src/commands/studio-launch.ts`. `scripts/studio-conformance.mjs` checks
a real binary against it, the way an app runs it:

```bash
node scripts/studio-conformance.mjs -- ./astrale          # or: -- bun bin/astrale.ts
```

An app starts it with stdin a pipe of its own, writes the token and a newline there first, and
holds the pipe open for as long as the Studio runs:

```bash
{ printf '%s\n' "$TOKEN"; cat; } | ASTRALE_STUDIO_LAUNCH=<generation> \
  astrale studio --embedded [path] [--port n]
```

**`--embedded`** turns on, together: a launch token is required; machine output (the events alone
on stdout); no Project unless `path` is given, never the working folder; any free loopback port
unless `--port` names one; the Studio answers its reported origin alone; and it ends with the app.
`--open`, `--dev` and `--install` are refused with it (exit 2), as is an argument the command line
cannot read (`--port` without a value): `hello`, then `error` `INVALID_FLAG`, exit 2.

**Events.** stdout carries NDJSON and nothing else: one JSON object per line, each at most 4096
bytes (`STUDIO_EVENT_MAX_BYTES`, newline excluded), its `event` and `launch` first, with the fields
below and no others. Every other line, the server's included, goes to stderr.

| event       | fields                                                                     | when                                              |
| ----------- | -------------------------------------------------------------------------- | ------------------------------------------------- |
| `hello`     | `contract`, `cli` (version), `pid`, `budget` (`bindMs`, `quietMs`)         | first, before anything is tried, even a refusal   |
| `progress`  | `phase`: `assets`, `server` or `index` (with `done`, `total`)              | while it starts; never after `ready`              |
| `listening` | `url`, `port`, `server` (its pid)                                          | the server bound its port; nothing may load yet   |
| `ready`     | `contract`, `url`, `port`, `pid`, `server`, `mode`, `workspace`, `failed`, `bootstrap` | indexed, and the server proved it is this launch's |
| `committed` | —                                                                          | after `ready`, each time a page has its first screen in the document: show the window |
| `rendered`  | —                                                                          | after `ready`, each time a page painted its first screen: telemetry |
| `workspace` | `workspace` (the folder)                                                   | after `ready`, each time the Studio opens another Project |
| `error`     | `code`, `message`, `exit`                                                  | the launch failed, or the Studio did after `ready`; the process exits with `exit` next |

- `launch` is the launch generation: the app's `ASTRALE_STUDIO_LAUNCH` (1 to 64 of `A-Z a-z 0-9
  _ . : -`; anything else is refused, exit 2), else one the CLI draws. It is on every event and on
  `/api/launch`, so an app that restarted the Studio drops whatever a former launch still says.
- `pid` is `astrale studio`: the process the app signals. `server` is the server it supervises.
- `url` is always `http://127.0.0.1:<port>`. The server binds the port itself (`--port 0`) and
  reports it on a private channel, so no port is checked free and then lost to another process.
- `ready` comes only once the index is done and the server on the port proved it is the one the
  CLI spawned for this launch (below). Without that, there is no `ready`: a server that does not
  bind within `budget.bindMs` (60 s), or goes `budget.quietMs` (180 s) without indexing another
  Domain, is killed with everything it started, and the launch ends with `error`
  `STUDIO_TIMEOUT`, exit 1. `failed` counts the Domains that could not be indexed (the Studio says
  why). `workspace` is the Project opened at launch, `null` with none.
- `budget` (`STUDIO_LAUNCH_BUDGET`) is that deadline, so a large Project takes as long as it keeps
  reporting: one `progress` of phase `index` (`done` of `total`) as each Domain lands or fails. An
  app that keeps a deadline of its own makes it an inactivity one: it restarts on every event, and
  allows at least `bindMs` until `listening`, then at least `quietMs` between events until
  `ready`. The CLI's deadline then ends a launch that stalls, with an `error` the app can show, and
  never the app's, which would kill a large healthy Project.
- `committed` is the page's word, from React's commit of its first real screen, that the screen
  is in the document: a level with what it reads answered (never "Connecting to studio…" or a
  level's loading line), or the Projects home with no Project open. It comes whether the window
  is visible or not: **show the window on it**, and on a deadline of the app's own after `ready`
  for a page that never loaded its script. It comes only from a page that holds this launch's
  session: a page its API refused (no session, or one that is not this launch's) shows the
  refusal and never says `committed`.
- The document says it too, for an app that reads it rather than the events (after a reload, say):
  `<html data-studio-committed="true">`, with `data-studio-screen` (`STUDIO_SCREEN_ATTRIBUTE`)
  naming the first screen, once per load: `project`, `home` (no Project open) or `refused` (the
  API refused the page, or did not answer; the screen says why). `refused` is committed too, and
  is no usable Studio: tell them apart by `data-studio-screen`, never by `data-studio-committed`
  alone.
- `workspace` comes each time the Studio opens another Project after `ready`, whoever asked: the
  page's folder menu, its Projects home, or the app itself (`POST /api/project/open`). It names
  the folder `/api/launch` answers as `project` from then on. The app's title, its reveal in the
  file manager and the folder it relaunches follow it, never a guess of the app's own. A Project
  opened before `ready` (by an app that opened one early) is said right after `ready`, in order. A
  folder no event could name (a path over `STUDIO_FOLDER_MAX_LENGTH`, 1024 characters, or with a
  control character) is not opened. The page then starts again at `/workspace`, a new load: its
  `committed` and `rendered` follow the `workspace`, and a window already shown stays shown.
- `rendered` follows two animation frames after the commit, once the screen is painted, and sets
  `data-studio-rendered="true"` on `<html>`. A hidden window paints nothing, so it may come only
  once the window is shown, or never: telemetry alone, never a reason to show a window.

**The launch token.** The app writes a secret of 32 to 512 printable ASCII characters (`!` to
`~`), then a newline, as the first line on the CLI's stdin, within 10 s of its start
(`STUDIO_TOKEN_WAIT_MS`); a `\r` before the newline is dropped. It is never on a command line,
where `ps` shows it, nor in an environment: a process's initial environment stays readable to
process inspection for its whole life, whatever it deletes, and is copied to whatever it starts
before deleting. The CLI hands the token to the server on their private
channel (fd 3), with a proof key drawn for this launch, as the first line there; the server binds
nothing until it has them (10 s), and no process either starts (agents, extraction, installs)
inherits them. Without `--embedded` there is no token.

The server proves itself before the CLI trusts the port: the CLI asks `GET /api/launch/proof` with
a fresh challenge (`x-astrale-studio-challenge`, 22 to 128 base64url characters), and the server
answers `{ contract, launch, pid, port, indexed, auth, proof }`, `proof` the HMAC-SHA256 of those
fields and the challenge under the proof key (`launchProofText`). The CLI checks the proof in
constant time, then the launch, the pid it spawned, the port and the index; nothing secret has
gone over HTTP until then, and the bootstrap of `ready` comes from the server on the channel, not
over HTTP. The route answers no credential and needs none; it exists only under a token.

Under a token, every API request (`/api/…`, the events stream included) is refused (401,
`no-store`) unless it carries one of:

- `Authorization: Bearer <token>`: the app itself.
- `x-astrale-studio-session: <session>`: a page the app loaded. The app loads the document with
  the one-use bootstrap of `ready` in `x-astrale-studio-bootstrap` (a request header on the
  webview's navigation); `POST /api/session/bootstrap` with the bearer mints another
  (`{ bootstrap, expiresInMs }`) for a second window. A bootstrap loads one document, within two
  minutes, and is read on a `GET` of the entry document `/` alone, as a navigation
  (`Sec-Fetch-Dest: document`, or none): another path, a frame, a fetch or a POST that carries it
  neither spends it nor is refused. A replayed, expired or unknown one is refused: 401, no session,
  and the page's public files as the body, so a reload that re-sent it goes on with the session
  its tab already holds. The document it loads carries the session in
  `<meta name="astrale-studio-session">`, is `no-store` and `Referrer-Policy: same-origin` (never
  `no-referrer`: WebKit then sends a same-origin write's `Origin` as `null`, which is refused);
  the page takes the session out of the document at once, keeps it in this tab's
  `sessionStorage`, and sends it on every request to its own API, the events stream included
  (read with `fetch`, not `EventSource`), always same-origin, with a same-origin referrer, and
  never following a redirect. Images and documents the page shows are fetched the same way.
- the agent's bridge routes (`/api/agent/bridge/…`) carry their own run-scoped grant.

No cookie is set: a cookie of one loopback port is sent to every other, a View preview's included.
No secret is ever in a URL, a log line, an error message or a diagnostic: a line the CLI cannot
read from its server is refused without being echoed, an event that would not fit its bound ends
the launch rather than be cut through a secret, and the conformance script redacts every secret
it saw before it prints a detail. The token, the proof key, the session and the bootstraps live in
memory only and are new for every launch. The page's files, and a document loaded without a
bootstrap, are public and hold no secret.

The host/origin guard runs first, token or not. Under `--embedded` it answers the reported origin
alone: `Host` exactly `127.0.0.1:<port>` (not `localhost`, not `[::1]`), and an `Origin`, when
present, exactly `http://127.0.0.1:<port>`. A page on another port (a View preview), another
origin, or another name for this one is refused (403) before any credential is read.

**A terminal's Studio.** Without `--embedded` there is no token and no event: a terminal gets the
lines it always did, and `--json` (or a stdout that is not a terminal) prints, once the server
answers, the descriptor `{ url, port, mode, workspace, dependencies? }` it printed before
contract 1. `workspace` is the Project opened, `null` with none. `dependencies`, there when a
Project's Domains were checked, holds one entry per Domain: its folder (`domain`), its `root` and
its dependency state (`status` and the rest; see [Dependencies](#dependencies)). Such a Studio
trusts every local process: the guard keeps other origins' pages out, not a process of the same
machine that calls its port. Use `--embedded` wherever that is not acceptable.

**No Project.** `astrale studio --embedded` without a path, and `astrale studio` without a path in a
folder that holds no Project, start with none. The page is then the Projects home, with no Project
to lead with: it offers to open one (the system's folder dialog, a folder read lately, or a typed
path); the API answers only `/api/launch`, `/api/ready`, `/api/events` and
`/api/project/{recent,pick,open}`, and refuses everything else with 409
`{ error, project: null }`. `POST /api/project/open { path }` opens one; every page,
told by the `folder` event, starts again from it, and a page that was not listening when it was
opened reads `/api/launch` on each `hello` of its events stream and starts again if a Project is
open. The app can open one the same way, with the bearer; either way it hears `workspace`.
`GET /api/launch` answers
`{ contract, launch, pid, project, indexed, auth, work }`; `GET /api/ready` 204 once the Project is
indexed, 503 before.

**Navigation.** The page's own requests are laid out here so that an app can judge each request
its webview reports, even when it cannot tell which frame made it or whether a click did:

- **Top level.** The page never navigates its window off its origin: it reloads, or moves within
  `http://127.0.0.1:<port>`. An app lets those through and refuses any other top-level navigation
  in its webview.
- **Frames.** The page frames one thing: a View's preview, from the CLI's View session server, at
  `http://127.0.0.1:<view port>/s/<session>/`. A View port is one of `STUDIO_VIEW_PORTS`, 4419 to
  4438 (`astrale view` takes no other), so the preview origins are exactly
  `studioViewOrigins()`: `http://127.0.0.1:4419` to `http://127.0.0.1:4438`. The frame is
  sandboxed without top navigation, so it cannot move the Studio's page, and its navigations stay
  inside it. An app registers those twenty origins as the frames it admits; one whose navigation
  hook cannot tell a frame from the window lets them through there (the page itself makes no
  top-level navigation to them) and refuses every other origin, other loopback ports included.
- **Popups** (new-window requests). The page makes them only on a click, always with
  `target="_blank" rel="noreferrer"`: links out (an agent's links, an instance's address) and a
  View popped out of its preview. An app opens `http:`, `https:` and `mailto:` ones in the system's
  browser or mail app and refuses the rest.
- **Downloads.** Under an app (a page that holds a session), a document the Studio cannot edit
  is handed over as a download: the page reads it from its own API (the documents route answers
  every type it does not show inline as an `attachment`), then asks for a download of a `blob:`
  URL of its own origin, named after the document. In a browser, it opens in a tab instead. A
  View's frame may ask for downloads too (its sandbox allows them), from a View origin. The
  page asks for no other. An app implements downloads for exactly these: a `blob:` URL of the
  Studio's origin, or a URL or `blob:` of a View origin, saved where the operator says (or to the
  Downloads folder), under the name suggested; and refuses every other download. An app that
  implements none refuses them all: the operator then cannot save a document from the Studio,
  and nothing else breaks.

The shell's content security policy enforces the rest. Scripts come from the page's own files,
plus the shell's one inline script, allowed by its hash. Connections go to its own origin alone.
Images come from the page itself, `data:` or `blob:`, never another origin, so markup an agent
writes cannot send anything out through an image. Frames come only from the View origins.
There are no plugins and no `<base>`, and nothing may frame the page (`frame-ancestors 'none'`).
Every other file is served under the same policy without the shell's inline script, so one opened
as a document (an SVG, say) runs nothing of its own. Every file is sent `nosniff`. `--dev` (Vite)
has no policy, and `--embedded` refuses it.

**Window chrome.** An app that draws its window controls over the page (an overlay title bar)
defines, in an initialization script that runs before the page's own,
`window.__ASTRALE_STUDIO_HOST_CHROME__ = { insetStart: 84 }` (`STUDIO_HOST_CHROME`): the room in
CSS pixels its controls take at the start of the top bar. It is a global, not an attribute,
because such a script may run before the document has an `<html>` to mark. The page then marks
`<html>` with `data-studio-host-chrome` and `--studio-host-inset-start`. Its 48 px top bar starts
after that room, and the bar and its empty stretches carry `data-tauri-drag-region` (and
`app-region: drag`); no control in it does. The no-Project page and a refusal draw an empty 48 px
strip that does the same. Without the global nothing changes, and a native title bar needs none
of this.

**Storage.** What the page keeps in the browser is a convenience of its origin, and nothing more:

- `localStorage` holds the theme, the lens, the Data tab, the chat tabs' side and width, the
  stage's state, the last datasets and the agent's unread marks;
- `sessionStorage` holds the tab's session.

The origin is `http://127.0.0.1:<port>`, so a new port starts from the defaults (the theme follows
the system's). An app that wants them kept reuses the port it remembers (`--port`), and takes a
free one on `STUDIO_PORT_BUSY`. What matters is on disk (§ On-disk state): settings, chats,
comments, layouts and the folders read lately. No cookie is set.

**Lifecycle.** The Studio ends with the app that started it, however the app ends:

- `astrale studio --embedded` stops when the pipe the app holds on its stdin closes (what is
  written there after the token is ignored), or when it is handed to another parent process. Keep
  stdin a pipe, open, for the Studio's lifetime; close it to stop the Studio (exit 0).
- The server watches the private channel `astrale studio` holds (fd 3) from its start, and that
  same stdin: killed outright, before `ready` or after, neither leaves the other behind.
- A stop asked during start-up (the asset copy, the server's start, its proof) ends the launch
  with the stop's status, 0, 130 or 143, and no `error`: a stop is never a failure.
- One deadline for a stop (`STUDIO_STOP_MS`): the server admits no new child, then hands back the
  View sessions it opened and puts down every child it holds (agent processes, extraction islands,
  installs), each by its process group, SIGTERM then SIGKILL after 2 s, all within 4 s; `astrale
  studio` gives it 5 s from the first stop before it kills the server's group.
- The server tells `astrale studio`, on the channel, each process group it holds and lets go, and
  holds a group until it is empty: a leader that exits has what it left in its group put down.
  A server killed outright cannot put down its work: `astrale studio` does it, SIGTERM then
  SIGKILL, for every group the server still held, then ends with `error`, exit 1.
- What outlives the Studio, on purpose: the CLI's View session server (`astrale view`), which also
  serves Views opened from a terminal. Each session the Studio opened is handed back as it stops;
  a View the operator popped out into a browser tab is held by that tab until the tab leaves or the
  session's idle budget (8 h) runs out. A server killed outright hands back nothing; its sessions
  end on that budget.

**Work under way.** Stopping the Studio cuts short what it is doing. `work` on `GET /api/launch`
lists it, empty when nothing is (`StudioWork`):

- `{ kind: 'agent-turn', count }`: `count` chats have an agent turn starting, queued or running;
- `{ kind: 'publish', domains }`: a Publish of each of `domains` is running;
- `{ kind: 'opening' }`: another folder is being opened.

The Studio itself refuses to open another folder while any of it is under way, for the same
reasons.

**Closing.** Before it closes the Studio on the operator's word (Close Project, a window closed,
the app quit), an app asks for the close disposition, and acts on the answer alone: reading
`work`, then stopping, leaves a moment in which an agent turn or a Publish can start.
`POST /api/launch/close` with the bearer (a page's session is refused, 401; a Studio without a
token answers 404) answers a `StudioClose`, `{ closing, work }`:

- **200, `closing: true`**: nothing was under way, or the body said `{ "interrupt": true }`; then
  `work` is what the close cuts short. From this moment the Studio starts no new work: an agent
  turn (a queued message stays in its queue), a Publish (refused `studio-closing`) or another
  folder are refused, for `STUDIO_CLOSE_HOLD_MS` (30 s) or until the app takes the close back with
  `DELETE /api/launch/close` (204). The app ends the launch within that time (closing stdin), or
  asks again.
- **409, `closing: false`**: work is under way and the body did not say to interrupt it. Nothing
  changes. The app tells the operator what `work` would be cut short, then asks again with
  `{ "interrupt": true }` on their word, or does not close.

A body is empty or `{ "interrupt": true | false }` (anything else is 400); any other method is
405. An app that relaunches the Studio, or that kept it on a refusal, takes the close back so the
Studio does not hold work off.

It exits with the statuses in [Exit status](#exit-status). The `error` event carries both the
status (`exit`) and the failure's `code`.

## Dependencies

Each Domain has one dependency state, computed in one place (`dependencyState` in
`server/domain/dependencies.ts`) and sent with the Domain (`DomainSummary.dependencies`):

| State | Means |
| --- | --- |
| `ok` | What is installed is what `pnpm-lock.yaml` pins. |
| `missing` | Nothing is installed. |
| `stale` | Something else is installed: which direct dependencies differ (pinned and installed versions), and how many packages below them. |
| `no-lockfile` | No `pnpm-lock.yaml` pins the Domain. The Studio never installs it (an install would write a lockfile); it shows the command instead. |
| `install-failed` | The last install at its install root failed, and the Domain is still `missing` or `stale`. |

The install root is the nearest directory with a `pnpm-lock.yaml` that lists the Domain as an
importer: the Domain's own folder when it has its own lockfile, its pnpm workspace's root when it is
a member. When more than one does, the one whose `node_modules` holds the SDK the Domain resolves
wins. A `stale` install is found by comparing each direct dependency's installed `package.json`
with the version the lockfile pins, and the snapshots the lockfile reaches with those of the
lockfile pnpm last installed from (`node_modules/.pnpm/lock.yaml`).

The extractors take a `ReadableDependencies` proof, made only from an `ok` state or a `no-lockfile`
one whose SDK is installed: a `missing` or `stale` Domain is never handed to the bundler. A failed
read is classified where it happens (`ReadFailure`, `kind`: `dependencies`, `source` or `studio`);
a bundler's unresolved import or missing export inside an installed `@astrale-os/*` package is a
dependency failure too. The raw text is kept as `details` only.

`POST /api/project/install` (`{ domainIds? }`, every Domain that needs it when absent) runs
`pnpm install --frozen-lockfile` once per install root: a second request for a root joins the run
under way. The run never writes a lockfile, streams its output as `install-output` events, is
stopped with its whole process group after 10 minutes, and then reads its Domains again; a failed
run leaves them `install-failed` until the next one starts. `GET` lists the runs. Every two seconds
the server also compares each Domain's lockfiles and `node_modules` with what it last saw, so an
install made in a terminal brings the Domain back by itself. `DOMAIN_STUDIO_PNPM` names another
program to run for `pnpm`. On a Mac without pnpm, the Studio's own Bun fetches one
(`bun x pnpm@10.34.9`, `PNPM_FALLBACK`), which hands over to the version the Domain's
`packageManager` names: a new Mac installs a Domain with no pnpm and no Node.

The page scales what it says to what is affected, each state a dot and a word or two: a line on
the Project level with one Install for every Domain that needs it, and an `install needed` state on
each such Domain's card, in place of what an unread Schema cannot say; in place of the canvas of a
Domain that cannot be read, the state, the packages that differ and one Install, with the run's
output, then the canvas once the Domain is read again; above a Domain that opens anyway (its Data
level, or a Schema read before), a slim line with the same Install.

Before it opens a Project, `astrale studio` lists the Domains whose dependencies are `missing` or
`stale` and, on a terminal, offers to install them; `--install` installs them without asking.
`--json` and non-TTY runs check them too but never ask: they install only under `--install`, and
the descriptor carries each Domain's state under `dependencies`. `--embedded` checks nothing before
starting, and refuses `--install`: each Domain's state is on `/api/project/domains`, and the page
offers the install.

## Repositories

The Studio keeps every repository of the open Project current with its remote's main branch by
itself (`server/workspace/repositories/`). The Project's repositories are the working trees that
hold its Domains, and the Project folder's own, each at or below the Project folder: a repository
the folder only sits in is never touched.

Each is fetched when the Project opens, when a Build page regains focus (what was fetched in the
last minute is not fetched again), and every five minutes. A fetch moves remote-tracking refs only,
never prompts (no terminal, no askpass, no credential window), and gives up after two minutes. A
failed fetch says nothing and is tried again after a minute, then twice as long each time, up to
half an hour. The main branch is the remote's `HEAD` (`origin/HEAD`), else `main`, else `master`;
the remote is `origin`, else the repository's only one.

When **Keep up to date** is on (the default; Settings → Project, kept per Project on this machine in
`workspaces/<name>-<hash>/repositories.json`, never in the repository), a repository on its main
branch, with no tracked change and no commit of its own, is fast-forwarded to what was fetched
(`git merge --ff-only <commit>`), and the Domains whose files moved are read again at once, as an
edit would be: the page keeps its place. Their cards on the Project map, or their frames on a
canvas, glow once in Build (not where motion is reduced). Nothing else runs by itself: no merge
that makes a commit, no rebase, stash, reset or checkout, no conflict resolved. A switch and
Resolve with agent, below, run only when the person asks.
A fast-forward waits while an agent turn, a Publish, an opening or an install is under way, and no
git runs while another one holds the repository (`index.lock`); one repository is worked on by one
round at a time. A file of the person's that a fast-forward would overwrite makes git refuse it:
nothing changes, and it is tried again on the next fetch or focus.

In Build, one quiet label in the bar always says the branch and how it stands against the remote's
main branch: the branch name, then a tick when current, an arrow and a count when behind,
`diverged`, `local changes`, or a cloud struck through when offline (`detached` names a detached
`HEAD`). With several repositories it says the worst of them, in that order, and opens on a row for
each, worst first. No commit is ever named.

| The label | The repository |
| --- | --- |
| `main` ✓ | holds its remote's main branch. |
| `main` ↓3 | is 3 commits behind it: on its main branch, Keep up to date fast-forwards it, else **Update** does. |
| `diverged` | has commits of its own, and the remote moved. |
| `local changes` | has tracked changes, or a file of its own in the way of a fast-forward. |
| `offline` | could not be fetched three times in a row over half an hour. |

Opened on one repository, the popover lists its branches to switch to: its own, then its remote's
it has none of its own for, the most recently committed first, searched past seven. A switch is
`git switch`, never forced, and runs only on a tree with no tracked change and nothing under way
(merge, rebase), never under an agent turn, a Publish, an opening or an install; a remote's branch
becomes one of its own, following it (`--track`). Git itself refuses a switch that would overwrite a
file it does not track. Otherwise the list stays and says why, in a word (`Local changes`,
`Agent working`, …).

**Resolve with agent** is offered where a merge, not a fast-forward, brings the repository current:
it is behind the remote's main branch and on another branch, has commits of its own, or a
fast-forward was refused. It starts one agent turn of the Studio's own, in a chat of its own made
the active one, under the agent's usual refusals and holding off fast-forwards and switches like any
turn (`server/workspace/repositories/resolution.ts` says what it is asked): merge the remote's main
branch into the current one, resolving conflicts while keeping the intent of both sides; run the
checks of the Domains the repository holds; never push, never force, and never reset, stash or
discard the person's uncommitted work: commit it first, or stop and say so. Once the turn ends, the
repository is read again: the branch holds what was fetched (**Merged**: how many files changed and
the first of them, whether the checks pass as the agent last said, **Push when ready** until its own
remote branch holds it), or it does not (**Not resolved**, its state as it was). Either keeps the
chat one click away, until `HEAD` moves again. The push is always the person's.

`GET /api/project/repositories` answers each repository's name, branch, state, counts, need,
whether it is resolvable, and the agent's resolution; `POST` takes `{ action: 'sync' }` (look
again, as a focus does), `{ action: 'update' }` (fast-forward what a fast-forward brings current),
`{ action: 'settings', keepUpToDate }`, `{ action: 'switch', repository, branch }` or
`{ action: 'resolve', repository }`; a switch or a resolve refused answers 409 with its reason
(`refusal`). `GET /api/project/repositories/branches?repository=<name>` lists one's branches and
what holds a switch off. A `repositories` event says when any of this changed, and which Domains a
fast-forward, a switch or a merge moved.

## Levels, lenses and tabs

The Studio reads at three levels. The breadcrumb in the header (Project › Domain) opens the
Project or another Domain; the **Schema | Data** switch beside it chooses whether the Domain's
Schema or one of its datasets is read (`S` and `D`, or ⌘K). The switch is a mode, drawn as one:
the level read is filled in its own colour.

The two levels ask different things, so the tabs in the middle of the header differ. A Schema is
read through **lenses**, a dataset through the Data level's **tabs**; a digit picks one.

| Schema lens | Question it answers |
| --- | --- |
| **Structure** `1` | What exists |
| **Behavior** `2` | What happens |
| **Rules** `3` | What is allowed and what must hold |
| **Views** `4` | What people see |

| Data tab | Question it answers |
| --- | --- |
| **Query** `1` | What the instance holds, through the Domain’s Queries (Live only) |
| **Access** `2` | Who may read and do what: on a dataset in Build, on the instance in Live |
| **Scenarios** `3` | What is expected to stay allowed or refused (Build only) |

**Build** reads the Project alone: its sources, its Drafts, and what each changes since its
latest published release. It lists, reads and names no instance, not even the one the Project
remembers Live on. **Live** reads one instance, picked under its button; beside the Domain's name,
the bar then shows the version the instance runs, and what it runs on its own there.

Wherever a Domain is named — the header, the frame around its Schema, the Index — its name stands
beside its icon: the one its Schema declares (`defineSchema`'s `icon`), else a filler of the same
size. On every lens the canvas frames what it draws as the open Domain: one area, named and
versioned; on Structure, every other Domain drawn stands in an area of its own beside it.

The header's top-left says where the Studio reads, one meaning per element:

- **Home**, the Astrale symbol, opens the Project overview; it is lit when that is what is on
  screen.
- **The folder** crumb names the Project by its folder's name, quietly, since it rarely changes.
  Opened, a menu as an editor's: the folder by its name and path, with **copy** and **reveal** in
  the file manager; **Open Folder…**, which asks through the system's own folder dialog (macOS;
  `zenity` on Linux) and, where the machine offers none, takes a typed path; and **Recent**, the
  folders read lately on this machine, each one click away.
- **The Domain** crumb switches Domain.

The browser tab says what is read, then the Project (`issues.astrale.ai — shop`), so several
Studios open at once are told apart.

The Studio shows the folder as it is. Of git, it says each repository's branch and how it stands
(see [Repositories](#repositories)) and no more: no working trees, no diff of what is uncommitted.
What the agents merge is read like any other change.

**Opening another folder** (chosen under the folder crumb) points the running Studio at that
folder: its Domains replace the ones read, the watcher follows, and the page starts again from its
Project level. A Domain both folders hold stays as it is. It
is refused, with nothing changed, for a path that holds no Domain, and while an agent turn or a
Publish is running in the folder being left. The Studio's own state is kept per folder, so each
one comes back as it was left. The dialog and the file manager open on the machine the server
runs on: they are offered only by a server bound to loopback, and `ASTRALE_STUDIO_FOLDER_PICKER=off`
switches them off.

Every level has the same layout: an **Index** listing what the canvas draws, the **Scene canvas**,
and a panel that reads the selection in sentences (the **Inspector** at the Domain level). The
canvas and the Index draw one Scene, projected from the level's data by the lens; a selection made
on either, from ⌘K, or from a comment is the same selection.

**Auto-arrange** lays a canvas out by what its Scene is. A Schema's relationships are a network,
not a flow, so Structure and Rules are laid out by what is linked to what: linked cards stand close
and the most linked stands in the middle (several arrangements are tried and the least tangled
kept); no two cards crowd each other; a module stands among the others as one frame; a Domain the
Schema only reaches is one tidy column or row of the Classes reached, on the side where its lines
are shortest; a junction that leads into another Domain stands just outside that Domain's frame;
and the whole is turned the way a landscape pane reads it larger. The same Schema is always laid
out the same way, and a card the reader placed stays where it was put. A Scene that leads its
links — the Project map, a dataset — is laid out in layers along them, and Behavior and Views in
their columns.

**Lines** are drawn curved or with right angles, as the reader chooses for every canvas of the
Project: the last button of the canvas toolbar, or Settings → Appearance. The choice changes the
drawing only. The same routes join the same cards, round the same boxes; relationships between the
same two cards still share one line, a union end still meets its Classes at a junction, and a name
still rides its line. Curved, a line is the simplest curve that leaves and enters its cards the way
its route does and passes through no card: one sweep from card to card where nothing stands in it;
else a sweep led through the middle of one or two of the route's own runs; else the route itself,
each bend as wide as the cards beside it allow. Behavior's ribbons are drawn one way.

A directed line ends in an arrowhead its end's count never covers. An "is a" line is dashed and
wears inheritance's own hue, a purple, at rest as when lit, with its name.

**Project level** (no lens; `workspace` in code and in its address). It reads at a glance and says
more only where the reader asks:

- **The Index** lists the Project's Domains, each by its icon, name and version, then, quieter, the
  Domains outside the Project they depend on (the Kernel, Shell). It lists no line.
- **The map** draws one card per Project Domain: its icon, its declared version and its state as a
  dot and a word or two (`behind`, `needs 0.10.0`, `unjudged`, `signed out`), whose sentence is
  read on hover or once the card is selected. Each dependency is a line in its verdict's tone,
  dashed while not judged. At rest a line says nothing: its words, the versions built against and
  the verdict, are drawn on a selected Domain's lines and on the line under the pointer. A
  dependency outside the Project is a quieter card in its own area. No revision or commit hash is
  drawn: they are read on a Domain's or a dependency's page.
- **The panel** reads the Project, a Domain, a dependency link or an outside Domain, and starts a
  Publish. On the Project it lists what asks for action, one row per session cause (signed out,
  registry unreachable): its Domains' icons, a Domain's name or a count, and the state in a word or
  two (`7 Domains · registry unreachable`). Opened, a row says its sentence, what ends it, the
  command to copy, **Read again**, and each Domain it concerns, selected on the map at a click. A
  Domain's own state is said on its card, never as an ask. The registry is folded until opened.

Every fact read from the registry keeps its own state: one that cannot be read is marked, and
nothing else is blanked.

The registry is read in the Studio's own process, by the CLI's registry code, and no command is
started for it. Your CLI session is the credential: the CLI's connection module resolves the Admin
target and your identity, opens the session for one read and closes it, and the Studio is handed
the registry's answers alone; it never reads your configuration or holds a key or a token. One
session answers every origin asked together, four at a time: Admin's Query has no predicate that
names several origins, so a Project's indexes are batched, not asked in one Query. An index stays
fresh for a minute, is then served while one read replaces it, and **Read again** asks at once;
"signed out" and "unreachable" are never kept. A refusal keeps the CLI's code and message, and a
Domain that is absent and one you may not read are the same answer.

A Domain is drawn by the icon its Schema declares, on its card, in the Index and in the panel: a
Project Domain's own, a Domain outside the Project by what a dependent's Schema holds of it, a
filler for one that declares none, the Kernel by its own mark.

A dependency's verdict counts the versions above the one the Domain is built against: `holds on all
3 newer`, `breaks on 1 of 3 newer` (in the warning hue), `the newest` when nothing is above it. A
Domain is past every version below it: one that no longer holds warns nowhere. When no Publication
carries the revision built against, nothing places the Domain among the versions, and the newest
one, which a new binding would choose, is judged alone (`holds on the newest`).

The Kernel has no Publications: its Schema ships with the SDK a Domain is built with. The registry
is never asked about it; its links carry no words (the Kernel Schema revision each Domain is built
against is read on the link's page), and no version of it is judged.

A Project that declares no Environment has nothing to publish, and the platform judges no changes
of it: its card reads `publishes to: no Environment`, and its Changes section says so.

The Project page opens on its **Folder**: its path, to copy or show in the file manager, and
another folder to open.

**Domain level**, one Domain's Schema:

| Lens | What it draws |
| --- | --- |
| Structure | Node Classes as cards and relationships as links, grouped by module. Classes of another Domain or of the Kernel that a relationship end accepts are drawn quiet, framed by their Domain. The **Domains** control draws other Domains whole beside the open one (below). Inheritance is always drawn: a named parent no relationship end accepts stands on the canvas too, linked by "is a". A Class that is or extends Kernel `Identity` keeps its own icon and wears the identity's emblem, a fingerprint, at the right end of its card, of its Index row and of its chip. A card counts and lists nothing, at any zoom: its relationships are its links, and its Properties are read in the Inspector. Selected, a Class reads under its name what it extends as a small graph (each Class it extends over it, those that extend it under it; the Kernel bases nearly every Class carries in one quiet line, `Node` never), then its Properties — its own, then the inherited ones named `Base.name` with their Domain's icon, a description behind a `?`; within one Class by what the Schema declares of each, not by name (its state Property, then the required ones, those written once first, then the optional ones, then those the Kernel writes by itself) — then its relationships; a state Property draws its machine as a small diagram (states by how far they are from the initial one, one arrow per pair of states), which names where a state goes when it is pointed at and opens large with every event on its arrow. |
| Behavior | What reaches the Domain and what it reaches beyond itself, its functions and the Classes they change, in three bands. The first, **External**, holds the Domain's triggers, the Views that call its functions, the Integrations it calls and the other Domains it calls. Each function links to the Classes it creates, updates, deletes, transitions, links or unlinks, and to the Integrations it calls. An Integration reads as its contract (`Git repository` for `gitRepository`) with the Provider its runtime declares as a badge (`GitHub`), or `provider unknown` where none is declared: never guessed from a key or a folder. Its operations are its rows, each with one small mark at most of what another attempt may do; its page lists the functions that call each, and keeps its id and paths under Details. A call to one reads `Git repository · readChanges · GitHub` wherever it is listed. A function that calls a Method of another Domain (a Class its Schema names, handed on as `<dependency>.classes.X.methods.m`) links to it too: that Domain is one box in the External band, the Methods called its rows, the call drawn at rest; the Method's page says whose it is, what it takes and which functions here call it, and opens it in its own Domain when the folder holds it. What the source reading cannot follow is said on the node. Each function wears its kind before its name, in the Index and on the canvas: a bolt for an Action, two steps joined by a line for a Workflow, nothing where nothing tells which (an abstract Method, another Domain's, a Publication's whose contract is not durable); a clock after the name says a schedule starts it. The Index lists the Domain's mutations in a group of their own, shut at first. |
| Rules | The Structure map with each Class card listing the rules on it: who may read, create, update, delete or call (Policies) and what must hold (constraints). A slot the Schema writes no Policy for says whom the Kernel admits in its place: `Owning Domain only`, or `Everyone`. The Index lists the Policies in words, those whose names open alike gathered under what they share, each by what tells it apart (`May read` › `Opportunity`, `Ticket`), then the forms of constraint. At a Policy's end stand the operations it decides, each in its own column down the list; how many places a rule applies to is read on the row pointed at or selected. A rule opens on a page drawn by `@astrale-os/visual`. |
| Views | A View page by page. The View is a card, the door: how it is built, where it mounts, the entrypoint marked, and where its sources do not back it (no code found, code not read). Each page its frontend's router declares is a card after it: what its code calls it, its path, the Classes it reads and what it can do, by the Class it does it to. A link the code writes is a line to the page it leads to, with the words on it. The canvas reads in columns by how many clicks a page is from the one the View opens on; a page no link read leads to stands last. A layout stands with the View and says how many pages it frames. A View whose frontend declares no route is one card, which says so. |

The **Domains** control of the Structure canvas lists the open Domain, every other Domain of the
Project and each Domain outside it the open one depends on (the Kernel, Shell). Each other
Domain is drawn one of three ways:

- **Hidden**: none of its Classes; each relationship that reaches it ends on one card for it.
- **Reached**, the default: the Classes the Domains drawn accept at their relationships' ends,
  quiet, in that Domain's own area — outside the open Domain's, one per Domain however many
  Domains reach it, named with the Domain's icon (the Kernel's own mark for the Kernel).
- **Whole**: every Class it declares, in an area of its own beside the open Domain's. Only a
  Domain whose Schema the Studio reads (a Project Domain, the Kernel) can be drawn whole: the
  Classes the open Domain imports never stand in for one.

Each Domain drawn whole is a framed area named with its version, its modules framed inside it, laid
out as its own canvas lays it out; the areas are packed apart, the open Domain's first. The
relationships between two areas are drawn across them, parallel ones on one route. An area drags
whole by its name, and a card dragged stays in its area. The choice and the arrangement are the
Domain's (`layout.json`), and **Auto-arrange** lays the composed canvas out again. The Index lists
one top group per Domain. A Class of another Domain reads on that Domain's own page, which names
it and opens it there; a comment on it is filed under that Domain.

Behavior, Rules and Views read the open Domain alone, and so does the Data level. A selection
only a Domain drawn whole declares is let go on leaving Structure.

**Data level**, one dataset of a Domain. **Data** opens the dataset last read on the Domain while
the Domain still declares it, else the Domain's one readable dataset, else its **Datasets** page,
which lists every dataset with why one cannot be read, or says what a Dataset is when there is
none. The dataset last read is kept per Domain in the browser. **Schema** comes back with the lens
and the selection kept. A Publication carries no dataset: its Data segment is disabled and says so.

A bar stands over the map under every tab. Its first line names the open dataset in the Data
accent, which also marks the switch's Data segment and the Index (clicked, the name opens the
Datasets page), says how many Nodes and Edges it holds, and sets the size it is read at. Its second
line is the question the tab answers.

> A dataset read at ×20 or ×100 is **faked**: the dataset as written, laid down that many times
> with its identities shared, to read the level at a size nobody wrote by hand. It is not a
> generated dataset, and the bar says so. Each size keeps its own arrangement of the map.

A Node's and an Edge's values are read in the order its Class's Properties are (its state, what
every one holds, what one may hold, what the Kernel writes), on its card and in its panel.

| Tab | What it draws |
| --- | --- |
| Query | Never the dataset whole. At rest, the dataset **measured against its Schema**: each Class with the Nodes it holds, each relationship with its Edges and, at each end, the links a Node really has against what the end declares; an end a Node breaks warns. The Index lists the Domain's **Queries** by the Class they start from; one picked is **asked**: the map draws the slice it reaches from the Nodes its parameters hold, and the panel lists its answer. |
| Access | The dataset read as one of its identities, or as anyone: per Node and per Edge, what that identity may read, traverse and call, and by which rule, with the Edges that prove it. Each verdict can be pinned to a Scenario. The Index also lists the Domain's Policies, as the Schema's Rules lens does: one selected says how many pairs (an identity, or anyone, and a Node or Edge it is decided over) it admits, each pair a sentence, and the map lights what it admits. A Policy selected on the Schema's Rules lens opens here on a dataset of its Domain. |
| Scenarios | The answers kept as expected: the dataset's Scenarios, each step judged on the dataset as written, the map lit with who a step acts as, what it acts on and the Edges its verdict stands on. |

> The Data level runs nothing: there is no Kernel behind it. What a function would do to a dataset
> is not a tab until one can be run on it; whether an identity may call it is Access's to say.

**In Live** the Data level reads the instance, read-only, and never a dataset: no dataset picker,
no Datasets page, no Scenarios. Query asks the instance's own Nodes. Access reads it **as the
identity View as chose**, through a session impersonating it: of each Class, how many Nodes it reads
beside how many there are; of each Node, its values (a withheld one marked), how many Nodes it
reaches along each relationship beside the root, and whether it may call each Method. Read and
traverse are the instance's answers; a call is the Method's Policy from the installed Schema, each
check decided by the Kernel as that identity. What the Schema alone says (anyone may call it, no
Policy) is marked **Schema**, not confirmed, and a check on what the call is given is **Can't tell**.
Every read is a bounded page, and dropped when the view moves on.

**Asking a Query.** Each parameter of the Query is a chip on the bar. A chip holds a Node, several,
or a value; opened, it lists what it can take with what asking with each gives, and a value's chip
lists the values the dataset holds for the Property it is compared with. A parameter the Query
requires is filled when the Query opens: with the Node selected on the map when it takes one, else
a Node the dataset names by a variable, else the one whose answer is fullest; an answer too large to
read holds one optional parameter the same way. A value the Studio picked wears a mark and says why,
and is changed like any other. **Read as** asks as one of the dataset's identities: the answer keeps
what that identity may read, and counts what it withholds.

> Asking is **approximate**: the Studio runs no Kernel. The answer follows what the Query reads
> from the Nodes its parameters hold; the Query's own filters beyond those values, its order and
> its bounds are not applied. A parameter the source reading cannot place is shown and not applied.

### Scenarios

A Scenario is a named list of steps written against one dataset. A step is one sentence: as an
identity (or anyone), read a Node or an Edge, traverse an Edge, or call a function, and expect it
allowed or refused. Each step names what it acts on as the dataset writes it — a Node by its path,
an Edge by its ends and relationship, a function by its handler key — so it outlives an edit that
keeps what it names.

Every step is judged again whenever the dataset or the Schema changes, and stands as expected, not
as expected, gone (what it names is absent), or can't tell, with why. Can't tell is
neither a pass nor a failure and is counted apart. Every Scenario states its limit:

> Each step is judged on the dataset as written; changes are listed as declared, not applied.

What a call is declared to change is read from its source, in the words of the Schema's Behavior
lens, and is never applied: every step of a Scenario is judged on the same written dataset. Scenarios are stored
in the Domain's `.domain-studio/scenarios.json`; a Scenario holds at most 200 steps, and a Domain
keeps at most 500 Scenarios (`SCENARIO_LIMITS` in `shared/contracts/scenarios.ts`).

## Publications

Any published version of a Domain opens at `/publication/<origin>/<version>`, from the Project
level or by address. The CLI's registry code reads the registry's index and downloads and verifies
the release's bundle against its digest and size; the Studio decodes it with an installed `@astrale-os/sdk` (the Project Domain of that
origin, else the Project's newest installed SDK) and projects it into the same render IR as a
Project Domain.

- It is read-only: it takes no comment, import request or agent edit, and every surface that would
  write says so in place. Ask answers from its Schema. That an Ask about a Publication or the
  Kernel changes no file is an instruction to the agent, in its prompt, not an enforcement: the
  fork runs at the access level you chose, like any turn.
- A published bundle holds the Schema alone. Behavior draws each function's declaration — the
  Class a Method works on, the Classes its input takes and its output returns — and none of its
  effects; its release says the rest it can (below). The Views lens draws the Views the Schema
  declares, with no View code to open. The Data level says that a Publication carries no dataset.
- Its release is read where its deployment serves it (`release.json`), admitted by the CLI's
  release reader only under the digest the Publication names: which Methods and functions it binds
  to code, which Views it serves and where, its HTTP routes, and the scopes it asks of an instance
  (`release` on the bundle). A Domain read Live holds the same facts as the instance recorded them
  when it installed the Domain, with the routes of the deployment a release pin names; one
  installed from a local build names no deployment, so it holds no routes. Behavior marks a
  function its release binds no code to **declared only**, one an HTTP route calls **HTTP** (its
  routes on hover and on its page), a Method of another Domain the release asks to call **may
  call**, and a Class it asks scopes on with them (**may read · update**). The Views lens marks a
  View the release serves **served** (where, on hover and on its page) and one it does not serve
  **declared only**. Where the release could not be read, nothing is shown in its place.
- A registry read shows its elapsed time. Past `REGISTRY_READ_LIMIT_MS` (index 1 min + bundle
  2 min + judgement 3 min) it says the limit it reached and offers **Read again**; an answer that
  arrives later still lands.
- One release is opened once per process: a second read of it joins the first, and the eight most
  recent projections are kept in memory. Downloaded bundles live in a temporary directory removed
  when the process exits. Only the canvas layout persists, in the Studio home.

## The Kernel

The Kernel (`@kernel`) is read-only like a Publication. Its Classes come onto a Schema's canvas
where that Schema builds on them, quiet, and read in the Inspector like any other, the parents no
relationship end accepts included. The Studio reads the
Kernel Schema shipped by a Project Domain's installed `@astrale-os/sdk`, through the same
extractor island as an authored Schema, so it is the Kernel that Domain is built against.

## Addresses

The URL names the place, so a reload, a pasted link, Back and Forward land where the reader was.

| Address | Place |
| --- | --- |
| `/project` | The Project level. `?domain=<id>`, `?origin=<origin>` or `?domain=<id>&dependency=<alias>` names the map's selection. |
| `/domain/<id>?lens=<lens>&select=<ref>` | A Project Domain's Schema. |
| `/domain/<id>/data?dataset=<path>&tab=<tab>&select=<id>&as=<identity>&verdict=<id>&scenario=<id>&step=<id>` | The Data level. Without `dataset`, the Domain's Datasets page. |
| `/publication/<origin>/<version>?lens=<lens>&select=<ref>` | One Publication, read-only. |
| `/` | No place: the Project's saved UI state decides. |

`<lens>` is `structure`, `behavior`, `rules` or `views`; `<tab>` is `query`, `access` or
`scenarios`. A part of an address that names nothing is reported, and the rest still opens.

A Domain's id is its folder's name and a hash of its path, so it differs from one machine to the
next. A link from outside the Studio names the Domain by its origin or its folder's name instead
(`/domain/crm.example.com`, `/domain/crm`); the Studio opens the one Domain that answers to it and
writes its id in the URL. A folder name that two Domains share names neither: their origins do.

`astrale studio --at <place>` (with or without `--background`) prints the link to a place, said in
words (`shared/contracts/address.ts`):

| Place | Link |
| --- | --- |
| `project` | `/project` |
| `<domain>` | `/domain/<domain>` |
| `<domain>/<lens>` | `/domain/<domain>?lens=<lens>` |
| `<domain>/class/<Class>` | `?lens=structure&select=class.<Class>` |
| `<domain>/action/<Class>.<method>`, `<domain>/action/<function>` | `?lens=behavior&select=function.<key>` |
| `<domain>/policy/<name>` | `?lens=rules&select=policy.<name>` |
| `<domain>/view/<slug>` | `?lens=views&select=view.<slug>` |
| `<domain>/<lens>/<kind>/<name>` | that one, under `<lens>` (`crm/rules/class/Invoice`: the rules on Invoice) |
| `/<path>` | a Studio address, as written |

A place that cannot be read is refused before anything starts (exit 2). What the Project does not
hold, the Studio says when the page opens, and shows the nearest thing that is. A Policy named by
its name is written by its Key once it is found (`select=policy.<origin>:policy.<name>`).

## Comments and Ask

`C` toggles comment mode and `A` Ask mode: pick an element, then comment on it or ask the agent
about it. An Ask runs in an ephemeral fork of the conversation.

A comment or an Ask lands on the element it was made on: a target is located by the surface it was
made on and its owning Domain, never at a namesake on another surface or Domain
(`client/src/lib/targets.ts`). Threads live in the Domain's `.domain-studio/comments.json`. Threads
waiting on the agent ride along with its next turn, and it answers them in place.

## Work panel and chats

The work panel docks at the bottom (the default), left or right, and holds two tabs:

| Tab | What it holds |
| --- | --- |
| **Agent** | The chat tabs and the selected conversation. Each tab is its own conversation, agent and model. Documents dropped in join the Domain's `.domain-studio/context/docs/`, and every turn lists them by path. |
| **Comments** | Open threads; opening one takes the canvas to what it points at. Resolved threads are hidden. |

A Project holds several conversations at once. Each tab keeps its own transcript, model,
harness-native session id and running turn, persisted under `$ASTRALE_HOME/studio/agent/`: two tabs
can work at the same time, and both survive a restart.

The model and the agent are picked from one control in the composer. A model of this chat's agent
switches this conversation's model in place. A model of the other agent opens a new chat on it,
never an existing tab: a harness session id means nothing to the other harness. The new chat
carries a summary of the one it continues (what was asked, what the agent answered, which files it
touched), sent with its first message and kept at the top as a collapsible chip. The original chat
is left as it was and stays resumable.

`+` opens a chat on the preferred model, the one starred in that menu; one star names both the
model and the agent. With nothing starred, a new tab continues with the agent in use, each agent
falls back to its own default (`opus[1m]` for Claude Code, `gpt-5.6-sol` for Codex), and the Studio
opens on whichever of the two this machine has.

Beside the model sits the chat's reasoning level. Its rungs are the ones the agent reports over ACP
for the model in use: Claude ends at Max plus the Studio's Ultracode, Codex goes to Ultra, and a
model without reasoning (Haiku) shows no meter. Left untouched, it runs the level the agent's own
configuration sets; a fork to the other agent carries the level to its nearest rung there.

**New domain**, on the Project page, opens one composer: a name and a first message. Sending runs
`create-astrale-domain <name> --yes` through the Studio's own Bun (`bun x`, so no Node is needed) in
the Project root (at `SCAFFOLDER_RANGE` in the CLI's `src/lib/scaffolder.ts`; the scaffold names no
instance), then `pnpm install` in the new Domain, stages the attached files into its
`.domain-studio/context/docs/`, and opens its first turn with the message as the Domain's creation
brief. A name alone does not send. A refusal (a taken name, an invalid slug) keeps the message and
files as typed; a Domain created without its brief still opens, with the message in its composer.
The name is the slug and, until changed, the origin: `crm` scaffolds `crm.example.dev` with a
comment marking it a placeholder; a dotted name (`crm.acme.dev`) is taken as the origin.

## Local agent harness

The Studio detects both local harnesses. `--harness` (or `DOMAIN_STUDIO_HARNESS`) locks the process
to one; the composer then offers only its models, and Settings says what holds the lock.

- **Claude Code:** authenticate with `claude /login`. The Studio can also route this harness through
  its Anthropic-compatible model-gateway settings.
- **Codex:** authenticate with `codex login`. Codex custom providers require the OpenAI Responses
  API, which the Astrale gateway does not expose, so Codex uses its own login.

The Studio runs the exact agent build each bundled ACP adapter is written for, not the `claude` or
`codex` on PATH: each adapter speaks a private protocol to its CLI and checks no version. The
versions come from `pnpm-lock.yaml`; `pnpm --dir studio run agents:pin` regenerates
`server/agent/harness/acp/pinned-binaries.ts`, and `pnpm --dir studio test` fails while it is stale.
The first turn, Ask or probe that needs an agent downloads its platform package from the npm
registry, verifies it against the lockfile's integrity and unpacks it under
`$ASTRALE_HOME/cache/agents`; the chat shows the progress. Logins and configuration are shared with
your own install (`~/.claude`, `~/.codex`). Every process running a build leases it, and a build no
live process holds is removed when a Studio starts or installs one. Conversations live in the
agents' own homes, so removing a build loses none. `astrale update` fetches the new release's builds
of the agents the Studio has installed, in the background.

`DOMAIN_STUDIO_CLAUDE_BIN` / `DOMAIN_STUDIO_CODEX_BIN` run a local executable instead
(`DOMAIN_STUDIO_CODEX_BIN=codex` for the one on PATH). Settings → Agent then shows its `--version`
and warns when it strays from the pinned build.

Every turn goes through the Studio's Agent Client Protocol (ACP) adapter: one short-lived stdio
connection per turn, using `session/new`, `session/resume`, configuration, prompt, update,
permission and cancel. Health checks and diagnostics use ACP directly; a re-probe opens a disposable
session, reads the agent's identity and model configuration and deletes the session without a
prompt. An Ask forks its parent conversation (`session/fork`) and deletes the fork afterwards; a
server that does not advertise fork, or a fork that fails before answering, gets a fresh ephemeral
session instead.

Model and reasoning level are remembered per chat. Both are set through the ACP session
configuration for new turns, resumed turns, Ask sessions and diagnostics, without rewriting the
harness's global configuration; the reasoning ladder is read after the model is set, since the
model decides which rungs exist. A level the model does not offer lands on its nearest rung.

### Access levels

Settings → Details holds the access level. **Workspace** runs the harness in its workspace-write
sandbox. **Full automation** (the default) permits unrestricted local commands, deploy and install
included. Either level lets the agent edit files and run commands with the authority you select,
which is why the server binds loopback only and answers only the Studio's own page.

## Views

A Domain's Views are drawn by its Views lens (`4`, or ⌘K → Views), page by page. Everything on it
is read from the frontend's sources, never run:

- **Pages** are the routes its router declares, recognized by how they are written, wherever
  they are written: TanStack Router's route per file (`createFileRoute`) and routes built in code
  (`createRoute`), React Router's routes nested in JSX (`<Route>`) and route objects
  (`createBrowserRouter`, `useRoutes`), descendant routes under the page that renders them
  included. A frontend that declares none of these is one page; nothing is inferred from a
  folder's layout or a file's name. A route whose path the code computes is counted, not drawn.
- **What a page reaches** is what the code its route renders reaches, followed one declaration at
  a time: the functions it calls, the Queries and Mutations it uses, the Classes those read. A
  feature imported through an index module counts only for what the page uses of it. A layout
  reaches what it renders itself, on each page it frames.
- **Links** are the `to` and `href` a page's code writes and the targets of its `navigate` and
  `redirect` calls, each led to the page it names, with the words on it where the code writes
  them all. A link whose target the code computes is said on its page's card; an `href` that names
  no page leads out of the View and is none.

A page selected opens its panel in the Inspector: its path and the parameters it takes, where its
router declares it, where it leads and which pages lead to it, and what its code calls, reads and
uses, each a way to that function, Class or definition. A function, Class or definition selected
under Views lists the Views whose code reaches it, and on which pages.

A View selected opens its own page: how it is built, where it mounts and is declared, its pages,
what its code calls and reads as a whole (or that it is not read, and why), and, in Live, one
action, **Open**, beside the active instance it opens on, chosen there. When it cannot open,
**Open** is disabled and the reason stands beside it: no active instance, an active instance you
do not own, or a Publication, whose bundle holds no View code. Build reads no instance: it has no
**Open**.

A View opens by its canonical
ViewPath, `/:<origin>:view.<name>`, through `astrale view` as the instance owner: the CLI resolves
the installed, verified View placement and owns the loopback Shell session, identity, delegation and
cleanup.

The Studio opens Views only on an instance you own in Admin (the Admin Policy
`OwnInstanceOrAdministerAdminInstance`). The instance choice beside **Open** lists the others —
instances you only use, local bookmarks such as a dev Kernel — greyed with the reason, and they
cannot be picked; an active instance set from a terminal that you do not own carries a warning,
and its Views are refused with the reason. On an owned instance, a View opens as the Admin
back-office opens it: resolved as the instance root and run as **Root**. Its **Open as** picker
lists Root, the instance's Users and its other Identities; **Switch & reload** impersonates the
selected one and reloads only the preview. The root and impersonation tokens stay in the CLI's
session server; the preview receives only its per-View grant.

## On-disk state

Per Domain, under `<domain>/.domain-studio/`:

| Path | Holds |
| --- | --- |
| `comments.json` | Comment threads. |
| `layout.json` | Each lens's canvas arrangement: positions by box id, folded groups, folds opened by hand. |
| `scenarios.json` | The Domain's Scenarios, every dataset's. |
| `context/user/`, `context/auto/` | Context handed to the agent: items you add, and items the Studio composes (mirrored as `.md` files). |
| `context/docs/<readable-name>` | Dropped documents. Their index is `context/documents/index.json`. |
| `.cache/` | Derived data, ignored by Git (its `.gitignore` is `*`). |
| `.cache/schema-bundle.json` | The last bundle built from the Domain's sources. |
| `.cache/baseline/` | The baseline that "changes since" is computed against: `ir.json`, `schema-root.json`, `files.json`, `meta.json`. |

The bundle cache is keyed by everything a bundle is derived from: the extractor program, the
Domain's anatomy files, the lockfiles that govern it (the nearest directory above the Domain that
has any), its installed SDK and the Studio's own extraction inputs. A persisted bundle is read only
under the same key and entry version, every build whose inputs held still while it ran replaces it,
and a failed build stands for 60 s at most. Program and SDK identity is read from file size and
modification time, so a reinstall that keeps both is not seen.

The baseline is the first bundle that holds a Schema, captured once. A failed extraction captures
nothing, and a baseline written in another format or projection version is captured again.

The Studio home is `$ASTRALE_HOME/studio/` (`~/.astrale/studio/` by default):

| Path | Holds |
| --- | --- |
| `settings.json` | Studio settings. |
| `harness-gateway.json` | The model-gateway configuration, mode `0600`. |
| `agent/` | Chats, transcripts, attachments and session ids, for every Project. |
| `workspaces/<name>-<hash>/` | One Project's UI state (`ui.json`), the Project map's arrangement (`layout.json`), its active chat and whether it is kept up to date (`repositories.json`). |
| `kernel/` | The Kernel canvas's arrangement. |
| `publications/<origin>/` | A Publication's canvas arrangement. |
| `running/` | One record per running `astrale studio` (`<pid>.json`), and each background Studio's output (`<launch>.log`). See [In the background](#in-the-background). |

Pinned agent builds live under `$ASTRALE_HOME/cache/agents`. `ASTRALE_HOME` moves all of it.

The files outside `.cache/` are user data, not caches. Settings and the gateway configuration are
decoded field by field: an unknown or malformed field is dropped, and the next save writes the
current shape. Documents keep their index at `context/documents/index.json` beside the files in
`context/docs/`; removing `context/documents/` loses the index.

## Layout and contracts

```
entries/            what the CLI imports, as `@astrale-os/studio/<entry>`: launch, modes, …
host/               the CLI as the server reaches it in process: the host the CLI hands it
shared/
  contracts/        the wire and disk contracts both sides import (see contracts/README.md)
  schema/           canonical reference identity helpers
server/
  host.ts           the host the server runs in (`studioHost()`), installed at launch
  launch/           start-up and shutdown, the launch token's gate, the parent link
  serve.ts          the request handler: guard, gate, launch state, events, API, page
  api.ts, api/      the HTTP router and one handler per capability
  cli.ts            the exact CLI `astrale studio` was launched by, for every CLI delegation
  process.ts        the one way to run a child: argv only, a deadline, Studio-wide limits
  groups.ts         process groups: whether one has a member left, and how one is put down
  reads/            read mechanics: a fact cache (fresh, stale-while-revalidate), batching, limits
  source/           where a Domain is read from: Build (the Project's code) or Live (an instance)
  domain/           Domain registration, boot and file watching, dependency state and installs
  introspect/       extraction islands, canonical projection, source overlay, bundle cache, diff
  workspace/        workspace scan, Domain creation, updates, Git
  workspace/repositories/  keeping each repository current: fetch, fast-forward, switch, resolve
  workspace/versions/  registry reads, Publications, change reports, compatibility, Publish
    registry/       the registry port, its in-process CLI-session adapter, and its reader
  state/            the allow-listed store under `.domain-studio/` and the Studio home
  agent/            harness adapters, chats, runs, Ask and their routes
  handoff/          what an agent turn is handed
  instances/        active-instance discovery and selection, and Live reads of an instance
  views/            View sessions through `astrale view`
  environment/      `.env.dev` / `.env.prod` editing
  test-domain.ts    test support: an on-disk Domain that is the whole workspace
  test-host.ts      test support: a host for a test, the CLI's rules stood in
  test-server.ts    test support: the server as a process, on a test's host
client/src/
  main.tsx          the page's entry: a Project open, or the Projects home
  app.tsx           header, level routing, Publications
  studio/           the three levels: bar, canvas, scene, lenses, index-rail, inspector,
                    rules, data, live, project, folder, dependencies, views, stage,
                    state-diagram, schema-level.tsx and its side pages
  studio/schema/    the Schema read model: inheritance, Modules, definitions, imports
  components/       shared UI: work panel, comments, Ask, command palette, settings
  lib/              API client, queries, store, addresses, targets, read-only rule
scripts/            `agents:pin`: the agent builds the ACP adapters are written for
```

`shared/contracts/` holds each definition once, in its semantic owner: `schema.ts` (render IR and
introspection results), `dependencies.ts` (a Domain's dependency state and its installs),
`project.ts` (persisted and Project state), `agent.ts` (the agent protocol), `runtime.ts` (runtime
configuration, events), `folder.ts` (the Project's folder), `repositories.ts` (the Project's git
repositories and how each stands), `source.ts` (where a Domain is read from: Build or Live),
`live.ts` (Live reads of an instance, and whom they read as), `release.ts` (what a release serves
and asks of an instance), `versions.ts` (the Project level: Publications, change reports,
compatibility, Publish, registry read limits), `scenarios.ts` and `launch.ts` (the embedding
contract: token, events, exit status, bootstrap and session). Contracts never import server or
client code.

The server parses each JSON body once as an untrusted record; a capability route admits only the
fields it owns before calling a typed repository or workflow. The client handles server-sent events
through one event-to-effects table behind one subscription.

Schema parsing delegates admission, semantic resolution, revisioning and dependency reachability to
the SDK the Domain installs: a Bun subprocess, started outside the Domain, bundles the authored
Schema module with that SDK and projects the admitted root into the Studio's render IR. A ts-morph
overlay adds only what the SDK does not carry: handler links, source spans and JSDoc.

Rules pages are drawn by `@astrale-os/visual` from the admitted root and its closure. `package.json`
takes it as a `file:` dependency on the archive checked in at
`vendor/astrale-os-visual-0.1.0.tgz`, whose bytes `pnpm-lock.yaml` pins (`vendor/README.md` says
where it is built from and how to refresh it); its theme is mapped onto the Studio tokens in
`client/src/studio/rules/rules.css`.

## Run from source

Use the Bun that the CLI's `.bun-version` names (1.4.4), first on PATH: in `--dev`, the Studio
server runs on the PATH `bun`, and the Schema extractor runs on the Bun that launched the CLI.
From the CLI checkout root:

```bash
bun --version                                        # 1.4.4
pnpm install
bun bin/astrale.ts studio --dev <project>            # Vite HMR + a watched server
ASTRALE_STUDIO_PUBLISH=off bun bin/astrale.ts studio --dev <project>
```

`--dev` runs a Vite dev server (client HMR) and `bun --watch src/studio-host/server.ts` (server
reload: the server with this checkout's CLI as its host), and extracts Schemas through this
checkout's CLI. `ASTRALE_STUDIO_DIR` points `--dev` at another Studio checkout.

`ASTRALE_STUDIO_PUBLISH` is `on` or `off`; unset is `on`. Any other value (`OFF`, `0`, `false`, an
empty value) stops the Studio at its start with a sentence that says so, rather than guess.

- `off` starts a Studio whose Publish route refuses every Publish (`publish-disabled`); the Publish
  dialog says why, and the Studio publishes nothing. Every other read, registry reads included,
  works as usual.
- It does not cover the agent. An agent turn runs commands with your own access and your own CLI
  sign-in, within the agent access level you choose, so it can publish from a Studio started with
  `off`.

## Tests

From the CLI checkout root:

```bash
pnpm --dir studio test        # the agent pins, and every Studio unit test (client/src, server, shared)
pnpm --dir studio typecheck   # the server/client/shared boundary
pnpm --dir studio test:e2e    # the Chromium suite, and its WebKit subset
STUDIO_E2E_PORT=4399 pnpm --dir studio test:e2e e2e/published.spec.ts
pnpm test                     # the CLI suite and every Studio unit test
```

`test:e2e` first builds the client into its own folder, `client/dist-e2e/<port>`
(`STUDIO_E2E_PORT`, 4397 by default), so a run never serves a build that `pnpm build` or another run
is rewriting. Playwright then starts the real server (`e2e/server.ts`) on the fixture in
`e2e/fixture`, with:

- `ASTRALE_HOME` at `test-results/astrale-home`, so no run reads or writes your home;
- `ASTRALE_STUDIO_PUBLISH=off`;
- `DOMAIN_STUDIO_PNPM` at `e2e/fake-pnpm.sh`, an install that downloads nothing;
- `DOMAIN_STUDIO_REGISTRY` at `e2e/registry-adapter.ts`: the Studio's registry, except that the
  index and bundle reads of an origin a spec serves are answered from
  `test-results/registry/<origin>.json`, through the same adapter the Studio reads Admin with. An
  origin no spec serves reaches the CLI's own session, which that fresh home has signed in to
  nothing. No test reaches the network. Only a run from source reads this variable: a build of
  the CLI (`__ASTRALE_BUNDLED__`) leaves it out, so a shipped binary never loads a module it names.

Before each run, `e2e/reset-state.ts` clears what the suite writes into the fixture (layouts,
comments, Scenarios, documents) and keeps `.cache/`. Outside CI, Playwright reuses a server already
answering on the port; stop it to test a change to the server. The first run on a machine needs
`pnpm --dir studio exec playwright install chromium webkit`.

Every spec runs in Chromium. The desktop app's webview is WebKit, so a WebKit project runs a subset
too (`playwright.config.ts`): the canvas smoke, a hidden window's first screen, and
`e2e/embedded.spec.ts`. That spec starts a second server as `astrale studio --embedded` starts
one (the grant on its channel, its reports read back, a home of its own in
`test-results/astrale-home-embedded`), loads the page with a bootstrap as the app does, and
requires the first screen reported, the canvas drawn, a save written, the events stream heard
and no request of the page refused. `--project=chromium` or `--project=webkit` runs one engine.
In either engine, every page runs under the shell's content security policy, and a scenario fails
on anything the policy refuses (the `page` fixture in `e2e/test.ts`).
