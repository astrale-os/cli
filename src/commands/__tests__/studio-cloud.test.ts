import { expect, test } from 'bun:test'

import { folderStudioOpts, studioUiOf } from '../studio-cloud'

test('astrale studio serves the cloud Studio page; an app still launches the local one', () => {
  expect(studioUiOf({})).toBe('cloud')
  expect(studioUiOf({ embedded: true })).toBe('legacy')
  expect(folderStudioOpts({ embedded: true })).toEqual({ embedded: true, ui: 'legacy' })
})

test('--legacy opens the local Studio, in a browser as the new one does', () => {
  expect(studioUiOf({ legacy: true })).toBe('legacy')
  const opts = folderStudioOpts({ legacy: true, port: '4400' }, false)
  expect(opts).toMatchObject({ ui: 'legacy', open: true, port: '4400' })
  expect(opts).not.toHaveProperty('legacy')
  expect(folderStudioOpts({ legacy: true, browser: false }, false)).toMatchObject({ open: false })
})

test('a person at a terminal gets a browser, unless --no-browser or machine output', () => {
  expect(folderStudioOpts({}, false)).toMatchObject({ ui: 'cloud', open: true })
  expect(folderStudioOpts({ browser: false }, false)).toMatchObject({ ui: 'cloud', open: false })
  expect(folderStudioOpts({ json: true }, true)).toMatchObject({ ui: 'cloud', open: false })
  expect(folderStudioOpts({ open: true, json: true })).toMatchObject({ open: true })
  // the detached child of --background never opens one: the command that started it does
  expect(folderStudioOpts({ detached: true }, false)).toMatchObject({ ui: 'cloud', open: false })
  expect(folderStudioOpts({ browser: false }, false)).not.toHaveProperty('browser')
})

test('the flags the folder Studio shares with the local one go through unchanged', () => {
  expect(
    folderStudioOpts({ port: '4400', install: true, background: true, at: 'crm/class/Customer' }),
  ).toMatchObject({
    ui: 'cloud',
    port: '4400',
    install: true,
    background: true,
    at: 'crm/class/Customer',
  })
})
