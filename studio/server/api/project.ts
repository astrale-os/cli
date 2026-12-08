/** Project-wide routes that do not require a DomainHandle. */
import type { ProjectRepositories } from '../../shared/contracts/repositories'
import type { KeeperAnswer } from '../workspace/repositories/keeper'

import { admitRunTarget } from '../../../src/commands/studio-schedules'
import { REFUSAL_WORDS } from '../../shared/contracts/repositories'
import { errorMessage } from '../../shared/error-message'
import { asString } from '../../shared/json'
import { agentWorkspace } from '../agent/workspace'
import { dependencyState } from '../domain/dependencies'
import { allDomains } from '../domain/registry'
import { listInstances, setActiveInstance } from '../instances/active'
import { listInstanceDomains } from '../instances/domains'
import { liveRead, releaseReader } from '../instances/live'
import { liveReaderOf } from '../instances/name'
import { actOnSchedule, listInstanceSchedules, runScheduleNow } from '../instances/schedules'
import { introspectionStatus, invalidate, rebuildAndAnnounce } from '../introspect/cache'
import { invalidateKernel } from '../introspect/kernel'
import { operandProblem } from '../process'
import { forgetSource, liveInstanceMap } from '../source'
import { readProjectUiState, updateProjectUiState } from '../state/project-ui'
import { storedSettings, updateStudioSettings } from '../state/settings'
import { buildCatalog } from '../workspace/catalog'
import { createDomain } from '../workspace/create'
import { folderOf, pickFolder, recentFolders, revealFolder } from '../workspace/folders'
import { installDomains, installer } from '../workspace/install'
import { openWorkspace } from '../workspace/open'
import { keeping } from '../workspace/repositories/keeper'
import { keepsUpToDate, keepUpToDate } from '../workspace/repositories/preference'
import { projectRoot, workspaceRoot } from '../workspace/root'
import { getStudioRuntime } from '../workspace/runtime'
import { versions } from '../workspace/versions/service'
import { badRequest, json, readJsonRecord, type Notify } from './http'
import { handleLayoutRoute } from './layout'
import { liveCallsOf, liveFileResponse } from './live'

const DOMAIN_ORIGIN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/u
const NODE_ID = /^[A-Za-z0-9._-]{1,255}$/u

export async function handleProjectRoute(
  req: Request,
  path: string,
  notify: Notify,
): Promise<Response | null> {
  if (path === '/api/project/runtime' && req.method === 'GET') {
    try {
      return json(await getStudioRuntime())
    } catch (error) {
      return json({ error: errorMessage(error) }, 502)
    }
  }

  if (path === '/api/project/domains') {
    // The registry answers this, NOT the bundles. Every read of the studio is gated
    // on this list — it is what turns "Connecting to studio…" into an interface —
    // and awaiting a bundle per domain to read one string held the whole UI behind
    // an extraction of the entire workspace. A domain not indexed yet answers under
    // its directory name and is announced again, under its origin, the moment its
    // bundle lands (see workspace/open.ts and workspace/watch.ts).
    const domains = allDomains().map((handle) => ({
      id: handle.id,
      origin: handle.origin || handle.id,
      ...(handle.origin ? {} : { originUnknown: true as const }),
      path: handle.root,
      schemaDir: handle.schemaDirName,
      dependencies: dependencyState(handle.root),
      configFile: handle.configFile,
    }))
    return json(domains)
  }

  // Install the dependencies of the Domains named (every one that needs it when none are): the
  // runs start or are joined here and stream over the events; this answers at once. Only Domains
  // named with `writeLockfile` are installed without a lockfile, writing one.
  if (path === '/api/project/install') {
    if (req.method === 'GET') return json(installer.runs())
    if (req.method === 'POST') {
      const body = await readJsonRecord(req)
      const named = body.domainIds
      if (
        named !== undefined &&
        !(Array.isArray(named) && named.every((id) => typeof id === 'string'))
      )
        return badRequest('domainIds is a list of Domain ids')
      const writeLockfile = body.writeLockfile
      if (writeLockfile !== undefined && typeof writeLockfile !== 'boolean')
        return badRequest('writeLockfile is true or false')
      if (writeLockfile === true && named === undefined)
        return badRequest('writeLockfile installs only the Domains it names')
      return json(
        installDomains(named as string[] | undefined, { writeLockfile: writeLockfile === true }),
      )
    }
    return badRequest('GET or POST')
  }

  // One repository's branches, to switch to: its own, then its remote's it has none of.
  if (path === '/api/project/repositories/branches' && req.method === 'GET') {
    const name = new URL(req.url).searchParams.get('repository') ?? ''
    const branches = await keeping()?.branches(name)
    return branches ? json(branches) : json({ error: REFUSAL_WORDS['unknown-repository'] }, 404)
  }

  // The Project's repositories, as the Studio keeps them current (repositories/keeper.ts). A
  // `sync` looks again, fetching what was not fetched lately (a page regained focus); `update`
  // fast-forwards what a fast-forward brings current; `settings` saves "Keep up to date"; `switch`
  // switches one repository's branch, on a clean tree; `resolve` has the agent bring one current.
  // A switch or a resolve refused answers 409, its reason in a word (`refusal`, `error`).
  if (path === '/api/project/repositories') {
    const root = projectRoot()
    const standing = (): ProjectRepositories =>
      keeping()?.standing() ?? {
        keepUpToDate: root === null || keepsUpToDate(root),
        repositories: [],
      }
    const answer = (done: KeeperAnswer | undefined): Response => {
      if (done === undefined) return json({ error: 'No Project is open.' }, 409)
      if (done.ok) return json(standing())
      const word = done.refusal === 'agent' ? undefined : REFUSAL_WORDS[done.refusal]
      return json({ error: done.error ?? word, refusal: done.refusal }, 409)
    }
    if (req.method === 'GET') return json(standing())
    if (req.method === 'POST') {
      const body = await readJsonRecord(req)
      if (body.action === 'switch') {
        const repository = asString(body.repository)
        const branch = asString(body.branch)
        if (!repository || !branch) return badRequest('repository and branch are names')
        return answer(await keeping()?.switchTo(repository, branch))
      }
      if (body.action === 'resolve') {
        const repository = asString(body.repository)
        if (!repository) return badRequest('repository is a name')
        return answer(await keeping()?.resolve(repository))
      }
      if (body.action === 'sync') {
        void keeping()?.sync('focus')
        return json(standing())
      }
      if (body.action === 'update') {
        await keeping()?.update()
        return json(standing())
      }
      if (body.action === 'settings') {
        if (typeof body.keepUpToDate !== 'boolean')
          return badRequest('keepUpToDate is true or false')
        if (root === null) return json({ error: 'No Project is open.' }, 409)
        keepUpToDate(root, body.keepUpToDate)
        notify({ type: 'repositories' })
        // turned on, what is behind is brought current now
        if (body.keepUpToDate) void keeping()?.sync('update')
        return json(standing())
      }
      return badRequest('unknown repositories action')
    }
    return badRequest('GET or POST')
  }

  if (path === '/api/project/state') {
    const { uiRoot: root, key: project } = agentWorkspace()
    if (req.method === 'GET') return json({ ...readProjectUiState(root), project })
    if (req.method === 'POST') {
      const body = await readJsonRecord(req)
      if (body.action !== 'update') return badRequest('unknown Project state action')
      // a page left open on a folder the Studio no longer reads saves nothing into this one
      if (typeof body.project === 'string' && body.project !== project)
        return json({ error: 'This page reads another folder than the Studio does now.' }, 409)
      const updated = updateProjectUiState(root, body.state)
      return 'problem' in updated ? json({ error: updated.problem }, 413) : json(updated.value)
    }
    return badRequest('GET or POST')
  }

  // The Project map's arrangement names no Domain: like the rest of the workspace's UI state,
  // it is kept on this machine for the scanned workspace, and written into no Domain.
  if (path === '/api/project/layout') {
    const body = req.method === 'POST' ? await readJsonRecord(req) : {}
    return handleLayoutRoute(req, agentWorkspace().uiRoot, body)
  }

  if (path === '/api/project/introspection' && req.method === 'GET') {
    return json(introspectionStatus())
  }

  if (path === '/api/project/rebuild' && req.method === 'POST') {
    const domains = allDomains()
    invalidateKernel()
    // what the registry answered is read again too: a refresh trusts no kept copy
    versions().registry.forget()
    await Promise.all(
      domains.map(async (handle) => {
        // Keep agent runs entirely outside this path. A manual refresh only replaces
        // derived domain reads; clients retain their current query data while this
        // rebuild runs, so the canvas never blanks between generations.
        // `invalidate(…, 'all')` drops the domain's Datasets too.
        invalidate(handle.id, 'all')
        await rebuildAndAnnounce(handle.id, notify)
        notify({ type: 'datasets', domainId: handle.id })
      }),
    )
    // the Project read asks again too, past what it held; the page is told what it finds
    versions().project.changed()
    return json({ refreshed: domains.length })
  }

  if (path === '/api/project/folder' && req.method === 'GET') return json(folderOf(workspaceRoot()))
  if (path === '/api/project/recent' && req.method === 'GET')
    return json(recentFolders(workspaceRoot()))
  // the system's own folder dialog, on this machine: it answers when the reader has chosen
  if (path === '/api/project/pick' && req.method === 'POST')
    return json(await pickFolder(workspaceRoot(), req.signal))
  // only ever the folder being read: the page names no path
  if (path === '/api/project/reveal' && req.method === 'POST')
    return json(await revealFolder(workspaceRoot()))

  if (path === '/api/project/open' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    return json(await openWorkspace(asString(body.path) ?? ''))
  }

  if (path === '/api/project/create' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    const result = await createDomain(asString(body.name) ?? '')
    if (result.ok) notify({ type: 'project-domains' })
    return json(result)
  }

  if (path === '/api/catalog') {
    return json(
      buildCatalog(
        allDomains().map((handle) => ({
          origin: handle.origin ?? handle.id,
          id: handle.id,
        })),
      ),
    )
  }

  if (path === '/api/settings') {
    if (req.method === 'GET') return json(storedSettings())
    if (req.method === 'POST') {
      const body = await readJsonRecord(req)
      if (body.action !== 'update') return badRequest('unknown settings action')
      return json(updateStudioSettings(body.settings))
    }
    return badRequest('GET or POST')
  }

  if (path === '/api/instances' && req.method === 'GET') return json(await listInstances())
  if (path === '/api/instances/domains' && req.method === 'GET') {
    const name = (new URL(req.url).searchParams.get('name') ?? '').trim()
    const problem = operandProblem(name, 'the instance name')
    if (problem) return badRequest(problem)
    return json(await listInstanceDomains(name))
  }
  if (path === '/api/instances/schedules' && req.method === 'GET') {
    const params = new URL(req.url).searchParams
    const name = (params.get('name') ?? '').trim()
    const origin = (params.get('origin') ?? '').trim()
    const problem = operandProblem(name, 'the instance name')
    if (problem) return badRequest(problem)
    if (!DOMAIN_ORIGIN.test(origin)) return badRequest('origin must be a Domain origin')
    return json(await listInstanceSchedules(name, origin))
  }
  if (path === '/api/instances/schedules' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    const name = (asString(body.name) ?? '').trim()
    const problem = operandProblem(name, 'the instance name')
    if (problem) return badRequest(problem)
    if (body.action === 'pause' || body.action === 'resume') {
      const schedule = asString(body.schedule) ?? ''
      if (!NODE_ID.test(schedule)) return badRequest('schedule must be a Schedule id')
      return json(await actOnSchedule(name, schedule, body.action))
    }
    if (body.action === 'run') {
      const call = admitRunTarget(body.call)
      if (!call) return badRequest('call must name a Function or a static Method')
      return json(await runScheduleNow(name, call, body.input ?? {}))
    }
    return badRequest('action must be pause, resume or run')
  }
  if (path === '/api/live/read' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    const reader = liveReaderOf(body.instance, body.as)
    if ('problem' in reader) return badRequest(reader.problem)
    const calls = liveCallsOf(body.calls)
    if ('problem' in calls) return badRequest(calls.problem)
    return json(await liveRead(reader, calls, req.signal))
  }
  // what Live's Overview draws: what each installed Domain depends on and its icon, as it runs
  if (path === '/api/live/domains' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    const reader = liveReaderOf(body.instance, body.as)
    if ('problem' in reader) return badRequest(reader.problem)
    return json(await liveInstanceMap(reader))
  }
  // the bytes of a file a Node holds, read as the reader: to be saved, never shown
  if (path === '/api/live/file' && req.method === 'POST')
    return liveFileResponse(await readJsonRecord(req), req.signal)
  // View as cleared, or its instance left: the identity's session and credential go at once
  if (path === '/api/live/release' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    const reader = liveReaderOf(body.instance, body.as)
    if ('problem' in reader) return badRequest(reader.problem)
    if (reader.as === undefined) return badRequest('the identity viewed as is missing')
    releaseReader(reader)
    forgetSource(reader)
    return json({ ok: true })
  }
  if (path === '/api/instances/use' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    const name = (asString(body.name) ?? '').trim()
    const problem = operandProblem(name, 'the instance name')
    if (problem) return badRequest(problem)
    return json(await setActiveInstance(name))
  }

  return null
}
