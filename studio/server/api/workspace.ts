/** Workspace-wide routes that do not require a DomainHandle. */
import { agentWorkspace } from '../agent/workspace'
import { dependencyState } from '../domain/dependencies'
import { allDomains } from '../domain/registry'
import { listInstances, setActiveInstance } from '../instances/active'
import { listInstanceDomains } from '../instances/domains'
import { liveRead } from '../instances/live'
import { liveInstanceOf } from '../instances/name'
import { introspectionStatus, invalidate, rebuildAndAnnounce } from '../introspect/cache'
import { invalidateKernel } from '../introspect/kernel'
import { asString } from '../json'
import { operandProblem } from '../process'
import { storedSettings, updateStudioSettings } from '../state/settings'
import { readWorkspaceUiState, updateWorkspaceUiState } from '../state/workspace-ui'
import { buildCatalog } from '../workspace/catalog'
import { createDomain } from '../workspace/create'
import { pickFolder, recentFolders, revealFolder } from '../workspace/folders'
import { detectGit } from '../workspace/git'
import { installDomains, installer } from '../workspace/install'
import { openWorkspace } from '../workspace/open'
import { initRepository, repository } from '../workspace/repository'
import { workspaceRoot } from '../workspace/root'
import { getStudioRuntime } from '../workspace/runtime'
import { versions } from '../workspace/versions/service'
import { badRequest, json, readJsonRecord, type Notify } from './http'
import { handleLayoutRoute } from './layout'
import { liveCallsOf } from './live'

export async function handleWorkspaceRoute(
  req: Request,
  path: string,
  notify: Notify,
): Promise<Response | null> {
  if (path === '/api/workspace/runtime' && req.method === 'GET') {
    try {
      return json(await getStudioRuntime())
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : String(error) }, 502)
    }
  }

  if (path === '/api/workspace') {
    // The registry answers this, NOT the bundles. Every read of the studio is gated
    // on this list — it is what turns "Connecting to studio…" into an interface —
    // and awaiting a bundle per domain to read one string held the whole UI behind
    // an extraction of the entire workspace. A domain not indexed yet answers under
    // its directory name and is announced again, under its origin, the moment its
    // bundle lands (see index.ts / watch.ts).
    const domains = allDomains().map((handle) => ({
      id: handle.id,
      origin: handle.origin || handle.id,
      path: handle.root,
      schemaDir: handle.schemaDirName,
      dependencies: dependencyState(handle.root),
      hasGit: detectGit(handle.root).hasGit,
      configFile: handle.configFile,
    }))
    return json(domains)
  }

  // Install the dependencies of the Domains named (every one that needs it when none are): the
  // runs start or are joined here and stream over the events; this answers at once. Only Domains
  // named with `writeLockfile` are installed without a lockfile, writing one.
  if (path === '/api/workspace/install') {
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

  if (path === '/api/workspace/state') {
    const { uiRoot: root, key: workspace } = agentWorkspace()
    if (req.method === 'GET') return json({ ...readWorkspaceUiState(root), workspace })
    if (req.method === 'POST') {
      const body = await readJsonRecord(req)
      if (body.action !== 'update') return badRequest('unknown workspace state action')
      // a page left open on a folder the Studio no longer reads saves nothing into this one
      if (typeof body.workspace === 'string' && body.workspace !== workspace)
        return json({ error: 'This page reads another folder than the Studio does now.' }, 409)
      const updated = updateWorkspaceUiState(root, body.state)
      return 'problem' in updated ? json({ error: updated.problem }, 413) : json(updated.value)
    }
    return badRequest('GET or POST')
  }

  // The Workspace map's arrangement names no Domain: like the rest of the workspace's UI state,
  // it is kept on this machine for the scanned workspace, and written into no Domain.
  if (path === '/api/workspace/layout') {
    const body = req.method === 'POST' ? await readJsonRecord(req) : {}
    return handleLayoutRoute(req, agentWorkspace().uiRoot, body)
  }

  if (path === '/api/workspace/introspection' && req.method === 'GET') {
    return json(introspectionStatus())
  }

  if (path === '/api/workspace/refresh' && req.method === 'POST') {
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

  if (path === '/api/workspace/repository') {
    if (req.method === 'GET') return json(await repository().read(workspaceRoot()))
    if (req.method === 'POST') {
      const body = await readJsonRecord(req)
      if (body.action !== 'init') return badRequest('unknown repository action')
      const result = await initRepository(workspaceRoot())
      // every Domain's standing reads git: the Workspace is read again
      if (result.ok) notify({ type: 'workspace', domains: allDomains().map((domain) => domain.id) })
      return json(result)
    }
  }

  if (path === '/api/workspace/recent' && req.method === 'GET')
    return json(recentFolders(workspaceRoot()))
  // the system's own folder dialog, on this machine: it answers when the reader has chosen
  if (path === '/api/workspace/pick' && req.method === 'POST')
    return json(await pickFolder(workspaceRoot(), req.signal))
  // only ever the folder being read: the page names no path
  if (path === '/api/workspace/reveal' && req.method === 'POST')
    return json(await revealFolder(workspaceRoot()))

  if (path === '/api/workspace/open' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    return json(await openWorkspace(asString(body.path) ?? ''))
  }

  if (path === '/api/workspace/create' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    const result = await createDomain(asString(body.name) ?? '')
    if (result.ok) notify({ type: 'workspace', domains: allDomains().map((domain) => domain.id) })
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
      const next = updateStudioSettings(body.settings)
      // `integrationsDir` is read while composing every domain's anatomy, so a settings
      // write is news to all of them — not to the one that happened to be on screen.
      for (const handle of allDomains()) {
        invalidate(handle.id, 'anatomy')
        notify({ type: 'anatomy-diff', domainId: handle.id })
      }
      return json(next)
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
  if (path === '/api/live/read' && req.method === 'POST') {
    const body = await readJsonRecord(req)
    const name = liveInstanceOf(body.instance)
    if (typeof name !== 'string') return badRequest(name.problem)
    const calls = liveCallsOf(body.calls)
    if ('problem' in calls) return badRequest(calls.problem)
    return json(await liveRead(name, calls, req.signal))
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
