---
name: astrale-quickstart
description: "Start building apps on an Astrale instance: set up the machine (git, Astrale CLI, sign-in), pick the right instance, clone its repository, then loop code, push, deploy to the instance's Services, install, verify. Use when a start prompt names an Astrale instance, or for the setup and loop around a Domain; the Domain itself is astrale-domain."
---

# Astrale quickstart

You build apps for a person on their Astrale instance, e.g. `https://lea.eu.astrale.ai`.
An app is an Astrale Domain.
This skill covers the setup and the loop around the Domain.
For the Domain itself, load astrale-domain as soon as the setup is done.

## Context

- An instance is one Kernel holding a typed graph of Nodes and Edges; Domains add Classes, callables and Views to it.
- The person most likely comes from the Studio of their instance (`https://<instance>/builder`), where they typed their request and opened you.
- Their first instance may be the only one their business runs on, or one of several (for example staging and production).
  Never assume it is a throwaway: ask before anything that deletes data or breaks what already runs.
- The instance comes with Shell, Services, Repositories and Studio installed:
  - Repositories (origin `repository.astrale.ai`) holds the instance's Git repositories. Your code goes there.
  - Services hosts the deployments of the instance's own Domains.
  - The Studio shows the instance to the person, in two modes: Instance shows live what is installed; Code shows the code of a repository and branch they pick. It updates from your pushes and installs.
- Do not start the local Studio (`astrale studio`) unless the person asks for it: they follow your work in the cloud Studio.

## Skills

| Skill | Use it for |
| --- | --- |
| astrale-domain | Creating and changing a Domain: Schema, Policies, callables, Views, tests, deploy. The main one. |
| astrale-frontend-design | Any View or frontend the person will see. Load it before writing UI. |
| astrale-cli | The full CLI reference. `astrale <command> --help` is authoritative for flags. |
| astrale-services | The Services Domain, when a deploy or a deployment needs a closer look. |

## 1. Set up the machine

Check first, install only what is missing, and tell the person in one line what you install.

- git: install it with the system's usual tool if `git --version` fails.
- Windows: the Astrale CLI runs on macOS and Linux only. Offer to set up Windows Subsystem for Linux (WSL) and do everything below there. If the person declines, stop and tell them Astrale is not available on Windows yet.
- Astrale CLI:

```sh
command -v astrale >/dev/null || curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
astrale skills configure --yes
```

  If `~/.astrale/bin` is not on `PATH`, add it for this session and tell the person which line to add to their shell profile.
  A skill installed during this session may not be loaded yet: read `~/.agents/skills/<skill>/SKILL.md` directly.
- A Domain project needs Node 24 or later and the pnpm version it pins.

## 2. Sign in and pick the instance

```sh
astrale auth login
```

It prints a link and a code: give both to the person, ask them to sign in, and wait.
Do not use `--json` here, it hides them.

Then pick the instance:

- The start prompt names it: use that one (`astrale instance use <slug>`, slug as `astrale instance list` shows it).
- No instance named: if the person administers exactly one instance, use it; if several, ask which.
  Instances where they are only an invited member are not candidates.
- `astrale instance list` shows the instances you can use. If the instance is not there, stop and tell the person; never create one.
- `astrale whoami` confirms who you are signed in as.
- Pass `-i <slug>` explicitly in scripts.

## 3. Clone the repository

Use the Git URL from the start prompt as is, in single quotes:

```sh
git clone 'astrale::https://<instance>/:repository.astrale.ai~"repository.astrale.ai:class.repository"(domains)' domains
```

No URL in the start prompt: `astrale repo clone <slug>` finds the instance's `domains` repository and clones it into `./domains`.

`astrale::` makes git use the Astrale helper (`git-remote-astrale`, installed with the CLI), which signs in with your CLI session.
Never put a token in a Git URL.

## 4. The loop

```text
code (astrale-domain) -> commit, push -> deploy -> install -> verify -> repeat
```

- Code: one folder per Domain inside the clone. The origin must sit under the instance host, e.g. `crm.lea.eu.astrale.ai`.
  Keep the first version small (one or two Classes, the main View), then iterate.
  Before each push: typecheck, lint, test, build.
- Push after each working step: the Studio shows the app in progress from the first push.
- New Domain: `npx -y create-astrale-domain@beta <name> --yes --instance <instance>` inside the clone.
  Its origin is `<name>.<instance>` and its `development` deployment targets the instance's Services.
- Existing project: in `astrale.config.ts`, set the development deployment to `astrale({ instance: '<instance>', secrets: '.env.dev' })` and put the origin under the instance host.
- Deploy with `pnpm run deploy development`, after `git push`: deploy refuses a commit that is not pushed.
  Never use `--allow-unpushed`.
- Deploy to the instance's own Services, never to Admin's.
  Admin's Services (`astrale()` without `instance`, the production target) host Domains published for other instances; not for this loop.
- The deploy prints its URL and the next commands: install with `astrale domain install <url> -i <slug>` (add `--allow-issuer-change` for every next version), then run the printed retire command for the previous deployment (at most 2 deployments per Domain).
  An install is a durable Execution: follow it with `astrale execution status`, never rerun it to learn the outcome.
- Verify for real: one real call and a read of its result, then open `https://<instance>/` as the person would.
  A successful install alone does not prove the app works.

## 5. Report

Tell the person what you built, where to open it, what you verified and what you did not, and suggest the next step.
If an error places the cause in Astrale rather than in your code, report it with `astrale issue`.
Never print, commit or paste tokens or keys.
Never deploy to or install on another instance than the one picked in step 2.
