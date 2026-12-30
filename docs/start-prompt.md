# Start prompt

The Studio's builder view sends a coding agent a start prompt that points it at the
astrale-quickstart skill shipped by this CLI. The prompt itself is owned by the Studio Domain, in
the `domains` repository (`studio/ui/builder/prompts.ts`): that module is the source of truth for
its wording and limits; this page summarizes it.

Sent by the Studio's buttons:

- Claude Code: `claude://code/new?q=<encoded prompt>`
- Codex: `codex://new?prompt=<encoded prompt>`
- Other agent: the same text, copied to the clipboard.

The link is opened with the person's click, through the top window (or the view's own window),
never through a frame of the Studio's own. Every click also copies the full prompt to the clipboard,
for the fallback.

## The prompt

```text
This is about my Astrale instance https://{{instance}} (CLI name: {{slug}}).{{account}}
Astrale is an operating system for companies: a graph of data where each app is a Domain that adds data types, business rules and views.
On Windows, the Astrale CLI only runs in WSL: offer to set it up, else tell me Astrale is not available there yet.
Install or update the CLI first: curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | ASTRALE_CHANNEL=beta sh, then export PATH="$HOME/.astrale/bin:$PATH"
Then run `astrale skills configure --yes` and follow the astrale-quickstart skill (~/.agents/skills/astrale-quickstart/SKILL.md).
Where to work: astrale call /:studio.astrale.app:function.agentContext --url https://{{instance}} --json
{{target}}
Clone the remote. If no branch is given, or it lacks the commit, start a temporary one there and tell me.

My request:
{{request}}
```

Filled by the Studio:

- `{{instance}}`: the instance's full domain, e.g. `lea.eu.astrale.ai`.
- `{{slug}}`: the first label of that domain. The CLI takes it with a warning: the skill uses the
  full domain (`astrale instance use`, `-i`).
- `{{account}}`: ` Sign the CLI in as <email>.` when the Studio knows the email the person signs in
  with, otherwise nothing.
- `{{target}}`: `Change my installed app <origin>, in its repository, directory and branch.` when the
  person changes one app, otherwise `To change an app, use its repository, directory and branch; else
  defaultRepository. Ask if unsure.` on one line.
- `{{request}}`: the person's text.

The prompt names no repository: `agentContext` answers the installed apps, each with the repository,
folder, branch and commit it was deployed from, and the instance's repositories. A Studio from
before that Function sends the Git URL of the instance's `domains` repository instead, which the
skill still accepts. The PATH line matters on a fresh machine: the installer does not edit the shell
profile, and git needs `git-remote-astrale` on `PATH`.

Everything else (git, Windows, sign-in, deploy to the instance's Services, skills) is in the
astrale-quickstart skill, so the prompt stays short and leaves room for the request. A change to
what the prompt expects from the skill reaches agents only once a CLI release embeds that skill.

## Request limit in the Studio

- At most 1,000 characters (code points).
- Second guard: each full encoded link (Claude Code and Codex) must stay under 3,000 characters.
  If emojis or rare characters push past it before 1,000 characters, the field stops there.
- At the limit, the field stops accepting text and shows: "1,000 characters max. You can ask
  Claude Code for more once it has started." (agent name from the button; "your agent" for Other
  agent).
- Before encoding: Unicode NFC, control characters removed except line breaks and tabs, at most two
  blank lines in a row, trimmed.
- Encoded with `encodeURIComponent`; a link is never cut afterwards.
