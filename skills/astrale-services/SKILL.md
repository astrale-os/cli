---
name: astrale-services
description: Deploy and manage Cloudflare-backed Services on Astrale's Admin instance, including generic Workers, APIs, infrastructure crons, and hosted Domain releases. Use for scaffolding, immutable deployments, promotion, secrets, Service crons, logs, ownership, access, retirement, and deletion. A Domain's own scheduled job is `onSchedule` in the Domain (astrale-domain), not a Service.
---

# Astrale Services

The installed `services.astrale.ai` Domain on the Admin instance:

- `CloudflareService`: the stable resource for one `(project, environment)`. Its URL and crons
  follow its current deployment.
- `CloudflareDeployment`: one immutable release of it. Its own URL serves that release until it is
  retired.
- Services hosts Workers. It never installs or uninstalls a Domain on a consumer Kernel.

| Task | Reference |
| --- | --- |
| A Domain's own job at fixed times | None: `trigger: onSchedule(...)` in the Domain ([astrale-domain workflows](../astrale-domain/references/workflows.md#on-a-schedule)); no Worker or cron |
| Generic Worker, API or cron (no Domain Schema, no installation) | [workflows.md](references/workflows.md) |
| Background job that must call an installed Domain as a separate account with its own Roles | [service-account-cron.md](references/service-account-cron.md) |
| Existing code or requirements → a callable Domain release, installed only on requested consumers | [deployer-agent.md](references/deployer-agent.md) |
| Operate a Service: promote or roll back, secrets, crons, logs, share, transfer, retire or delete | [workflows.md](references/workflows.md) |
| Ownership and access, wire payloads, results | [schema.md](references/schema.md) |

- Use the exact returned Service and deployment ids.
- A successful deploy, a published package and an installed consumer release are three separate
  facts: verify each one the outcome needs.
