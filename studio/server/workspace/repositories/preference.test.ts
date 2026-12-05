import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { workspaceStateRoot } from '../../state/home'
import { UnreadableState } from '../../state/state-file'
import { keepsUpToDate, keepUpToDate } from './preference'

// the choice is the machine's: these tests keep theirs in a home of their own
const home = realpathSync(mkdtempSync(join(tmpdir(), 'studio-keep-home-')))
const homeBefore = process.env.ASTRALE_HOME
beforeAll(() => {
  process.env.ASTRALE_HOME = home
})
afterAll(() => {
  if (homeBefore === undefined) delete process.env.ASTRALE_HOME
  else process.env.ASTRALE_HOME = homeBefore
  rmSync(home, { recursive: true, force: true })
})

describe('"Keep up to date"', () => {
  test('on for a Project never asked', () => {
    expect(keepsUpToDate(join(home, 'projects', 'fresh'))).toBe(true)
  })

  test('saved per Project, on this machine, never in the Project', () => {
    const one = join(home, 'projects', 'one')
    const two = join(home, 'projects', 'two')
    mkdirSync(one, { recursive: true })
    expect(keepUpToDate(one, false)).toBe(false)
    expect(keepsUpToDate(one)).toBe(false)
    expect(keepsUpToDate(two)).toBe(true)
    const saved = join(workspaceStateRoot(one), 'repositories.json')
    expect(saved.startsWith(join(home, 'studio'))).toBe(true)
    expect(JSON.parse(readFileSync(saved, 'utf8'))).toEqual({ keepUpToDate: false })
    expect(keepUpToDate(one, true)).toBe(true)
    expect(keepsUpToDate(one)).toBe(true)
  })

  test('a file this Studio cannot read keeps the Project up to date, and is not written over', () => {
    const root = join(home, 'projects', 'unreadable')
    const state = workspaceStateRoot(root)
    mkdirSync(state, { recursive: true })
    writeFileSync(join(state, 'repositories.json'), '{"keepUpToDate":"sometimes"}')
    expect(keepsUpToDate(root)).toBe(true)
    expect(() => keepUpToDate(root, false)).toThrow(UnreadableState)
    expect(readFileSync(join(state, 'repositories.json'), 'utf8')).toBe(
      '{"keepUpToDate":"sometimes"}',
    )
  })
})
