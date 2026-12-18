# Start prompt for a coding agent

The Studio of an instance (`https://<instance>/builder`) opens a coding agent with this prompt:

- Claude Code: `claude://code/new?q=<encoded prompt>`
- Codex: `codex://new?prompt=<encoded prompt>`
- Other agent: the same text, copied to the clipboard.

The link is opened with `window.location` (or a link), never inside an iframe.

```text
Build an app on my Astrale instance https://{{instance}} (CLI name: {{slug}}).
If the Astrale CLI is missing: curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
Then run `astrale skills configure --yes` and follow the astrale-quickstart skill (~/.agents/skills/astrale-quickstart/SKILL.md).
Repository: git clone '{{gitUrl}}'

My request:
{{request}}
```

Filled by the Studio:

- `{{instance}}`: the instance's full domain, for example `lea.eu.astrale.ai`.
- `{{slug}}`: its name for the CLI, as `astrale instance list` shows it and `astrale instance use`
  takes it, so the agent picks the right instance at once when the person has several.
- `{{gitUrl}}`:
  `astrale::https://{{instance}}/:repository.astrale.ai~"repository.astrale.ai:class.repository"(domains)`
- `{{request}}`: the person's text.

Everything else (git, Windows, sign-in, deploy to the instance's Services, skills) lives in the
`astrale-quickstart` skill, embedded in each CLI release, so the prompt stays short and leaves
room for the request. The skill reaches people only through a CLI release.

## Request limit

- The request field takes at most 1,000 characters, with a counter under it (`640 / 1,000`).
- At the limit the field stops accepting text and shows: "1,000 characters max. You can ask
  Claude Code for more once it has started." (agent name from the button; "your agent" for Other
  agent).
- The full encoded link stays under 2,500 characters; emojis or rare characters can stop the
  field before 1,000 characters, with the same message.
- Before encoding: Unicode NFC, remove control characters except line breaks, collapse more than
  two blank lines, trim. Encode with `encodeURIComponent`; never cut a link afterwards.
- Every click also copies the full prompt to the clipboard, as a fallback.
