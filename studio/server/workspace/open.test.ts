import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import type { DependencyState } from '../../shared/contracts/dependencies'
import type { bootDomain } from '../domain/boot'

import { STUDIO_FOLDER_MAX_LENGTH } from '../../shared/contracts/launch'
import { releasePreparation, reserveRun } from '../agent/run/live-state'
import { allDomains, unregisterDomain } from '../domain/registry'
import { askClose, CLOSING, takeBackClose } from '../launch/closing'
import { pickFolder, recentFolders, rememberFolder } from './folders'
import { indexDomains, openWorkspace, quiesce, workUnderWay } from './open'
import { displayPath } from './repository'
import { initWorkspaceRoot, stoppers, workspaceRoot } from './root'
import { resolveTarget } from './scan'

const PROJECT = `import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain })
`
const DOMAIN = `import { defineDomain } from '@astrale-os/sdk/domain'
import { schema } from './schema/index.js'
export default defineDomain({ schema, runtime: {} as never })
`

// The recent folders are the machine's: these tests keep theirs in a home of their own.
const home = realpathSync(mkdtempSync(join(tmpdir(), 'studio-open-home-')))
const homeBefore = process.env.ASTRALE_HOME
beforeAll(() => {
  process.env.ASTRALE_HOME = home
})
afterAll(() => {
  if (homeBefore === undefined) delete process.env.ASTRALE_HOME
  else process.env.ASTRALE_HOME = homeBefore
  rmSync(home, { recursive: true, force: true })
})

const made: string[] = []
/** A folder holding one Domain folder per name. */
function workspace(...domains: string[]): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-open-')))
  made.push(root)
  for (const name of domains)
    for (const [file, text] of Object.entries({
      'astrale.config.ts': PROJECT,
      'domain.ts': DOMAIN,
      'schema/index.ts': 'export const schema = {}\n',
    })) {
      mkdirSync(dirname(join(root, name, file)), { recursive: true })
      writeFileSync(join(root, name, file), text)
    }
  return root
}

const OK: DependencyState = {
  status: 'ok',
  installRoot: '/',
  lockfile: '/pnpm-lock.yaml',
  command: { cwd: '/', argv: ['pnpm', 'install', '--frozen-lockfile'] },
}

/** Booting, stood in for: which Domains came online, and which were stopped. */
function booting() {
  const booted: string[] = []
  const stopped: string[] = []
  const boot = (async (handle) => {
    booted.push(handle.root)
    return {
      origin: handle.id,
      dependencies: OK,
      renderFingerprint: 'sha-test',
      stop: () => stopped.push(handle.root),
    }
  }) as typeof bootDomain
  return { boot, booted, stopped }
}

/** The Studio reading `root`, every Domain of it online. */
async function reading(root: string, boot: typeof bootDomain) {
  initWorkspaceRoot(root)
  await indexDomains(resolveTarget(root), boot)
}

const roots = () =>
  allDomains()
    .map((domain) => domain.root)
    .sort()
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(async () => {
  await settled()
  await quiesce()
  for (const stop of stoppers.values()) stop()
  stoppers.clear()
  for (const domain of allDomains()) unregisterDomain(domain.id)
  initWorkspaceRoot('')
  for (const root of made.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('opening another folder', () => {
  test('the Studio reads its Domains: those of the folder left are stopped and gone', async () => {
    const shop = workspace('billing', 'support')
    const desk = workspace('tickets')
    const { boot, booted, stopped } = booting()
    await reading(shop, boot)
    expect(roots()).toEqual([join(shop, 'billing'), join(shop, 'support')])

    expect(await openWorkspace(desk, boot)).toEqual({ ok: true, root: desk, domains: 1 })
    expect(workspaceRoot()).toBe(desk)
    // the folder left leads the recent ones; the one being read is not offered
    expect(recentFolders(desk)[0]).toEqual({
      root: shop,
      display: displayPath(shop),
      name: basename(shop),
    })
    expect(recentFolders(desk).map((folder) => folder.root)).not.toContain(desk)
    expect(recentFolders(shop)[0]?.root).toBe(desk)
    // the registry answers at once; indexing follows behind the answer
    expect(roots()).toEqual([join(desk, 'tickets')])
    expect(stopped.sort()).toEqual([join(shop, 'billing'), join(shop, 'support')])
    await settled()
    expect(booted).toContain(join(desk, 'tickets'))
    expect([...stoppers.keys()]).toEqual(allDomains().map((domain) => domain.id))
  })

  test('a Domain both folders hold stays as it is', async () => {
    const shop = workspace('billing', 'support')
    const { boot, booted, stopped } = booting()
    await reading(shop, boot)

    expect(await openWorkspace(join(shop, 'billing'), boot)).toMatchObject({ ok: true, domains: 1 })
    expect(roots()).toEqual([join(shop, 'billing')])
    expect(stopped).toEqual([join(shop, 'support')])
    await settled()
    // billing was online already: it is not booted a second time
    expect(booted.filter((root) => root === join(shop, 'billing'))).toHaveLength(1)

    // back in the first folder, its Domains are listed as its own scan finds them, whichever
    // was kept: the first one listed is the one a page opens on
    const listed = () => allDomains().map((domain) => domain.root)
    expect(await openWorkspace(shop, boot)).toMatchObject({ ok: true, domains: 2 })
    expect(listed()).toEqual(resolveTarget(shop).map((domain) => domain.root))
    const tools = workspace('audit')
    expect(await openWorkspace(tools, boot)).toMatchObject({ ok: true })
    expect(await openWorkspace(join(shop, 'support'), boot)).toMatchObject({ ok: true })
    expect(await openWorkspace(shop, boot)).toMatchObject({ ok: true })
    expect(listed()).toEqual(resolveTarget(shop).map((domain) => domain.root))
    expect(listed()).toHaveLength(2)
  })

  test('is refused, and changes nothing, for a path that is no folder of Domains', async () => {
    const shop = workspace('billing')
    const empty = workspace()
    const { boot, stopped } = booting()
    await reading(shop, boot)

    expect(await openWorkspace('billing', boot)).toEqual({
      ok: false,
      error: 'Give the folder’s full path, from / or ~.',
    })
    expect(await openWorkspace(join(shop, 'nowhere'), boot)).toEqual({
      ok: false,
      error: `Nothing is at ${join(shop, 'nowhere')}.`,
    })
    expect(await openWorkspace(join(shop, 'billing', 'domain.ts'), boot)).toMatchObject({
      ok: false,
    })
    expect(await openWorkspace(empty, boot)).toEqual({
      ok: false,
      error: `No Astrale Domain is in ${empty}.`,
    })
    expect(await openWorkspace(shop, boot)).toEqual({
      ok: false,
      error: 'This folder is the one already open.',
    })
    expect(workspaceRoot()).toBe(shop)
    expect(roots()).toEqual([join(shop, 'billing')])
    expect(stopped).toEqual([])
  })

  test('is refused while an agent turn works in the folder, which is work under way', async () => {
    const shop = workspace('billing')
    const desk = workspace('tickets')
    const { boot } = booting()
    await reading(shop, boot)
    expect(workUnderWay()).toEqual([])
    const turn = reserveRun('chat-open-test')!
    try {
      // what an app reads on `GET /api/launch` before it closes the Studio
      expect(workUnderWay()).toEqual([{ kind: 'agent-turn', count: 1 }])
      expect(await openWorkspace(desk, boot)).toMatchObject({
        ok: false,
        error: expect.stringContaining('An agent turn is running here'),
      })
      expect(workspaceRoot()).toBe(shop)
    } finally {
      releasePreparation('chat-open-test', turn)
    }
    expect(await openWorkspace(desk, boot)).toMatchObject({ ok: true })
  })

  test('is refused while a close the app was granted holds, until it is taken back', async () => {
    const shop = workspace('billing')
    const desk = workspace('tickets')
    const { boot, stopped } = booting()
    await reading(shop, boot)
    expect(askClose(workUnderWay(), false)).toEqual({ closing: true, work: [] })
    try {
      expect(await openWorkspace(desk, boot)).toEqual({ ok: false, error: CLOSING })
      expect(workspaceRoot()).toBe(shop)
      expect(stopped).toEqual([])
    } finally {
      takeBackClose()
    }
    expect(await openWorkspace(desk, boot)).toMatchObject({ ok: true })
  })

  test('is refused for a folder the app could not be told of', async () => {
    const shop = workspace('billing')
    const { boot } = booting()
    await reading(shop, boot)
    for (const folder of [join(shop, 'x'.repeat(STUDIO_FOLDER_MAX_LENGTH)), join(shop, 'a\nb')])
      expect(await openWorkspace(folder, boot)).toMatchObject({
        ok: false,
        error: expect.stringContaining(`at most ${STUDIO_FOLDER_MAX_LENGTH} characters`),
      })
    expect(workspaceRoot()).toBe(shop)
  })

  test('indexing under way gives way: it boots no more Domain of the folder left', async () => {
    const shop = workspace('a', 'b', 'c', 'd', 'e')
    const desk = workspace('tickets')
    const booted: string[] = []
    const release: (() => void)[] = []
    const slow = (async (handle) => {
      booted.push(handle.root)
      await new Promise<void>((resolve) => release.push(resolve))
      return { origin: handle.id, dependencies: OK, renderFingerprint: 'sha', stop: () => {} }
    }) as typeof bootDomain
    initWorkspaceRoot(shop)
    void indexDomains(resolveTarget(shop), slow)
    await settled()
    // two at a time
    expect(booted).toHaveLength(2)

    const opened = openWorkspace(desk, slow)
    await settled()
    for (const go of release.splice(0)) go()
    await settled()
    for (const go of release.splice(0)) go()
    expect(await opened).toMatchObject({ ok: true, root: desk })
    // the three Domains still waiting were never booted
    expect(booted.filter((root) => root.startsWith(shop))).toHaveLength(2)
    expect(roots()).toEqual([join(desk, 'tickets')])
    for (const go of release.splice(0)) go()
  })
})

describe('the recent folders', () => {
  test('a folder that is gone is no longer listed', () => {
    const gone = workspace('billing')
    const kept = workspace('tickets')
    rememberFolder(gone)
    rememberFolder(kept)
    rmSync(gone, { recursive: true, force: true })
    const listed = recentFolders('/elsewhere').map((folder) => folder.root)
    expect(listed[0]).toBe(kept)
    expect(listed).not.toContain(gone)
  })
})

describe('the system’s folder dialog', () => {
  test('is not offered where it is switched off: the reader types a path instead', async () => {
    const before = process.env.ASTRALE_STUDIO_FOLDER_PICKER
    process.env.ASTRALE_STUDIO_FOLDER_PICKER = 'off'
    try {
      expect(await pickFolder('/')).toEqual({
        status: 'unavailable',
        reason: 'The folder dialog is switched off.',
      })
    } finally {
      if (before === undefined) delete process.env.ASTRALE_STUDIO_FOLDER_PICKER
      else process.env.ASTRALE_STUDIO_FOLDER_PICKER = before
    }
  })
})
