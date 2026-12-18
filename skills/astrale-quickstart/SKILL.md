---
name: astrale-quickstart
description: "Start building on Astrale from zero: install git and the Astrale CLI, sign in, clone the dev instance's Domain repository, then the loop code -> commit -> git push -> deploy -> install -> check in the browser. Read first when a person asks you to build an app on Astrale or on their dev instance; it hands over to astrale-domain for the Domain itself."
---

# Astrale quickstart

Astrale is the foundation of a company operating system: every instance runs a Kernel holding a
typed graph, and each application is a Domain (schema, rules, actions, views) installed on it.
You build Domains as code in a Git repository that lives on the instance, deploy them, and install
them on the instance.

## 1. Environment

Check each tool, install only what is missing.

```bash
git --version
command -v astrale
```

Git:

- macOS: `xcode-select --install` (or `brew install git`)
- Debian or Ubuntu: `sudo apt-get install -y git`
- Fedora: `sudo dnf install -y git`
- Windows: work in WSL (Ubuntu), then as above

Astrale CLI (macOS and Linux; it also installs `git-remote-astrale`, which lets git reach
`astrale::` URLs):

```sh
curl -fsSL https://raw.githubusercontent.com/astrale-os/cli/main/install.sh | sh
```

Add `~/.astrale/bin` to `PATH` if the installer says so. Node 24 and pnpm are needed to build a
Domain (`corepack enable` gives pnpm).

Sign in, then select the instance:

```bash
astrale login
astrale instance list
astrale use <instance>
```

`astrale login` prints a link and a code: give both to the person and wait until they confirm.

## 2. The dev instance

- The person's instance has a full domain, such as `marc.eu.astrale.ai`; the prompt that started
  you usually names it. Its name for the CLI (`<instance>` below) is the first label: `marc`. `https://<instance>/` is the instance, `https://<instance>/builder` its
  Studio.
- It is a dev instance: it exists to build and try apps. Deploy and install freely there; never
  touch another instance unless the person asks.
- It holds one Git repository for its Domains:
  `astrale::https://<instance>/:repository.astrale.ai~"repository.astrale.ai:class.repository"(domains)`.
  Plain git works with it once the CLI is installed; your Astrale sign-in is the only credential.

## 3. The loop

```bash
astrale repo clone <instance>     # git clone of the Domains repository, into ./domains
cd domains
```

1. Code: one folder per Domain. To create or change a Domain, read the `astrale-domain` skill now
   and follow it (scaffold, schema, rules, actions, views, tests).
2. Commit and push: `git add -A && git commit -m "feat(<domain>): ..." && git push`. Push before
   you deploy: a deployment records the commit and the repository it was built from.
3. Deploy, from the Domain folder: `pnpm run deploy development` prints the deployment URL.
4. Install it on the instance:

   ```bash
   astrale domain install <url> -i <instance>
   ```

5. Check: open `https://<instance>/` in the browser and use the app as the person will. Fix, then
   repeat from step 1.

## Errors

- `You are not signed in`: run `astrale login`, then retry.
- `Your account cannot read/push to this repository`: the person needs the `repository.reader`
  (or `repository.writer`) role on the instance; ask them, do not work around it.
- `Repository not found`: check the instance name; `astrale repo clone` finds the right URL.
- `This push is too large`: one push request carries at most 64 MB; push fewer commits at a time
  and keep build outputs and large files out of Git.
