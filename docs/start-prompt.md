# Start prompt (v2, after Marc's review of 18/12 18h32)

Sent by the Studio's buttons:

- Claude Code: `claude://code/new?q=<encoded prompt>`
- Codex: `codex://new?prompt=<encoded prompt>`
- Other agent: the same text, copied to the clipboard.

Opened with `window.location` (or a link), never an iframe.

## The prompt (8 lines + the request, v5: context + Windows line)

```text
I copied this prompt from the Astrale Studio: I've just claimed my first Astrale instance as a builder and want to build my first app.
Astrale is an operating system for companies: a graph of data where each app is a Domain that adds data types, business rules and views.
Build my app on my instance https://{{instance}} (CLI name: {{slug}}).
On Windows, the Astrale CLI only runs in WSL: offer to set it up, otherwise tell me Astrale is not available on Windows yet.
If the Astrale CLI is missing: curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh, then export PATH="$HOME/.astrale/bin:$PATH"
Then run `astrale skills configure --yes` and follow the astrale-quickstart skill (~/.agents/skills/astrale-quickstart/SKILL.md), which has all the details.
Repository: git clone '{{gitUrl}}' domains

My request:
{{request}}
```

Filled by the Studio:

- `{{instance}}`: the instance's full domain, e.g. `lea.eu.astrale.ai`.
- `{{slug}}`: its name for the CLI (`astrale instance use`), so the agent picks the right one at once when the person has several instances.
- `{{gitUrl}}`: `astrale::https://{{instance}}/:repositories.astrale.ai~"repositories.astrale.ai:class.repository"(domains)`
- `{{request}}`: the person's text.

The clone names its folder `domains`: without it, git names the folder after the end of the URL, `class.repository"(domains)`.
The PATH line matters on a fresh machine: the installer does not edit the shell profile, and git needs `git-remote-astrale` on `PATH`.

Everything else (git, Windows, sign-in, deploy to the instance's Services, skills) is in the astrale-quickstart skill, so the prompt stays short and leaves room for the request.
This needs the skill in a CLI release before launch.

## Request limit in the Studio

Measured (instance `lea.eu.astrale.ai`):

- Fixed part: about 880 characters, 1,210 once encoded with the link prefix.
- With a 1,000-character request: about 2,620 encoded in English, about 2,980 in French full of accents (accents weigh more), so the 3,000 guard rarely triggers.
- Tested on Marc's Mac on 18/12: a 2,540-character link opens Claude Code and Codex correctly.

Rules for the field:

- Maximum 1,000 characters, shown under the field as a counter (`640 / 1,000`).
- At the limit, the field stops accepting text and shows: "1,000 characters max. You can ask Claude Code for more once it has started." (agent name from the button; "your agent" for Other agent).
- Second guard: the full encoded link must stay under 3,000 characters (2,540 tested OK on Marc's Mac; 3,000 to test once). If emojis or rare characters push past it before 1,000 characters, the field stops there too, with the same message.
- Before encoding: Unicode NFC, remove control characters except line breaks, collapse more than two blank lines, trim.
- Encode with `encodeURIComponent`; never cut a link afterwards.
- The full prompt is also copied to the clipboard on every click, for the fallback.
