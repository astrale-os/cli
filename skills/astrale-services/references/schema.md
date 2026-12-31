# Services contract

Origin `services.astrale.ai`. Operations run on the Admin instance: `astrale call ... --admin`
(`--admin=<bookmark>` for an explicit Admin target). An instance that installs Services answers the
same Methods with `-i <its full domain>` instead.

## Resources and ownership

| Resource | Contract |
| --- | --- |
| `Service` / `CloudflareService` | The stable `(project, environment)` resource; its name is given by Services at the first deploy and never chosen; its URL serves `current_deployment`. States `active`, `deleting`. Not owner-scoped: another caller never gets its own copy of the same project and environment |
| `service_owned_by` | At most one owner. On Admin an Organization, set by the first deploy, which pays for the Service; on an instance's own Services the instance's credits pay |
| Access: `read`, `deploy` or `admin` | What one Service gives to one Identity (a person, a group, a service account), one at most; a group's is its members' |
| `Deployment` / `CloudflareDeployment` | One Worker build and frozen configuration; opaque label over the Service name, build digest and configuration digest; its own URL and, when requested, its own signing identity. States `deploying`, `active`, `failed`, `retiring`, `retired`; retirement is permanent |
| `deployment_of`, `current_deployment` | A deployment belongs to its Service and follows its ownership and access; promotion changes which active deployment the Service serves |

### Who may do what

| Access | Opens |
| --- | --- |
| `read` | `list`, `logs`, `schedules`, `secrets` |
| `deploy` | `read`, and `deploy`, `promote`, `setSecret`, `setSchedule` |
| `admin` | `deploy`, and `share`, `unshare`, `shares`, `transfer`, `delete`, `CloudflareDeployment.retire` |

On Admin:

- The administrators of the owning Organization administer its Services without being given access. A
  member creates Services for it and gets `admin` on those; on the others it has only what was shared.
- The first deploy gives the Service to the caller's only Organization, reached directly or through a
  group. A caller of several names one as `owner`, else `invalid-deployment` lists their names and
  ids; a caller of none is refused `invalid-deployment`.
- `deploy` access is enough to deploy an existing Service without being in its Organization, which
  keeps paying.
- A service account made by `Organization.createServiceAccount` is not in the Organization and cannot
  be added: a member creates the Service, then shares it with `deploy`. A Shell service account can
  be a `member` (`Organization.grantAccess`), of one Organization only.
- A Service still owned by a person or a group moves to an Organization, chosen the same way, at the
  next deploy by someone who administers it, or by `transfer`; the owner it leaves keeps `admin`.
  Until then a caller with only `deploy` is refused `service-owned-elsewhere`.
- `transfer` gives a Service only to another Organization of the caller.

On an instance's own Services:

- Any Identity may own a Service: the caller by default, or an `owner` it is or acts as (`ActAs`).
  Whoever acts as the owner administers the Service. `transfer` takes any such Identity.

Everywhere:

- Without any access, `list` leaves the Service out and the other Methods answer `SERVICE_NOT_FOUND`
  / `DEPLOYMENT_NOT_FOUND`; with too little, `SERVICE_ACCESS_DENIED` with `{ needed, access }`.
  `deploy` answers `service-owned-elsewhere` to both.
- A Service whose owner was deleted takes no deploy until someone with `admin` access transfers it.
- Registering an account grants none of this authority.

## Deploy input

Static `CloudflareService.deploy` takes `WorkerDeploymentRequestV1` from
`@astrale-os/sdk/deployment/worker`. Assemble and send it with
`@astrale-os/adapter-astrale/services`; a hand-written `serviceKey`, `entry` or flat module payload
is not this contract.

| Member | Meaning |
| --- | --- |
| `format`, `version` | `astrale.worker.deployment-request`, `1` |
| `project`, `environment` | Stable Service coordinates |
| `buildDigest`, `label` | Derived from the admitted Worker bytes and configuration |
| `worker` | `mainModule`, build `manifest`, `modules`, optional `assets`; each content envelope carries encoding, decoded size and base64 content or chunks |
| `configuration` | Canonical `astrale.worker.configuration` v1: compatibility date and flags, vars, declared secret names, and the `record`, `signingIdentity`, `router` booleans |
| `secrets` | Values for exactly the declared names; write-only |
| `record` | Opaque bytes and media type, present exactly when the configuration requests a record |
| `readiness` | Optional paths that must answer 200 with the uploaded version's `x-astrale-worker-version` |
| `promote` | Default `true`; `false` leaves the current deployment unchanged |
| `owner` | Optional owner of a Service this deploy creates or moves: on Admin, an Organization of the caller; a bare node id (no `@`). It never moves a Service an Organization owns |

- Services recomputes the build and the address. Runtime settings and secret names enter the label;
  secret values do not.
- The same release reuses its deployment and may update its secret values in place. New code or
  configuration makes another deployment; earlier ones keep serving until retired.
- Never edit configuration (such as appending compatibility flags) after hashing.
- Host-owned bindings, never user vars or secrets: `WORKER_URL`, `ASTRALE_BUILD_DIGEST`,
  `ASTRALE_VERSION_METADATA`, `ASTRALE_SIGNING_IDENTITY`, `ROUTER`, `ASSETS`.

## Results

```text
WorkerDeploymentResponseV1 =
  { kind: 'deployed', state: 'created' | 'reused',
    secrets: { state: 'bound' | 'unchanged' | 'updated' }, deployment: Summary }
| { kind: 'rejected', reason, message, retryAfter?: ISO instant }
Summary = { id, url, label, serviceId, service, project, environment,
            owner: Identity Path, state, current: boolean, createdAt, retiredAt?,
            buildDigest, configuration: digest, signingKeyId?,
            record?: { contentType, contentBase64 } }
reason  = invalid-deployment | address-mismatch | build-mismatch | service-owned-elsewhere
        | deployment-conflict | deployment-retired | hosting-unavailable | service-unavailable
```

- `bound`: secrets bound at creation; `unchanged`: a reused deployment's secrets match;
  `updated`: rewritten in place on that deployment only.
- A refusal changed nothing, except `service-unavailable`, which may follow effects a rerun
  converges.
- A JSON response or exit 0 alone does not prove deployment success. The adapter throws
  `ServicesRefusal` on a rejection.
- An ownership, access or validation refusal needs corrected intent. On `service-unavailable`,
  rerun the same release within bounds and its `retryAfter`. Never allocate another project to route
  around ownership.

## Management

- Static `CloudflareService.hosting` describes hosting. `list({ project?, environment? })` returns
  visible deployment summaries, not Service rows: `summary.serviceId` for Service Methods,
  `summary.id` to retire a deployment.

| Receiver | Methods |
| --- | --- |
| `CloudflareService` | `promote({label})`, `transfer({owner})`, `share({identity,access})`, `unshare({identity})`, `shares({})`, `setSecret({name,value})`, `secrets({})`, `setSchedule({crons})`, `schedules({})`, `logs({label?,tail?,since?})`, `delete({})` |
| `CloudflareDeployment` | `retire({})` |

- `share` gives `read`, `deploy` or `admin` in place of the access the Identity had; `identity` is a
  bare node id. `unshare` takes back that access alone: a group the Identity is in may still let it in.
  `shares` lists the accesses given, not the owner nor its Organization's administrators.
- `setSecret` updates the current deployment only. No `deleteSecret`: adding or removing a secret
  name changes the configuration and needs a new deployment; removing a name from a new deployment
  leaves it in older ones.
- Services keeps no secret values; listing metadata never recovers them.
- To rotate a non-current generic Worker release, redeploy its exact original input with updated
  values and `promote: false`. Domain releases: the
  [identical redeploy and restore-current procedure](../../astrale-domain/references/deployment.md#secrets-of-a-deployment);
  the Domain adapter always promotes.
- Services never creates consumer Domain or Function nodes nor returns their installed ids. A Domain
  release's origin, revision, issuer and Publication belong to its deployer; its record is opaque to
  Services and admitted by the Domain tooling. Installing it is a separate consumer operation.
