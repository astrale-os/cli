# Start prompt for a coding agent

The GUI's "Deploy your first app" button opens Claude Code or Codex with this prompt. `{{instance}}`
is the instance's full domain (for example `marc.eu.astrale.ai`), `{{name}}` its first label (`marc`), and `{{request}}` is the person's
request: a chip's prompt or their own text. Keep it short: the `astrale-quickstart` skill carries
the details and changes with each CLI release.

```text
You are building an app on Astrale, the foundation of a company operating system: each app is a
Domain (schema, rules, actions, views) installed on an Astrale instance. My dev instance is
{{instance}}.

1. Install git if it is missing, then the Astrale CLI:
   curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
2. Sign in with `astrale login` (show me the link and the code), then `astrale use {{name}}`.
3. Run `astrale skills configure --yes`, then read the astrale-quickstart skill
   (~/.agents/skills/astrale-quickstart/SKILL.md) and follow its loop: clone, code, commit,
   git push, deploy, install, check in the browser.

My request: {{request}}
```
