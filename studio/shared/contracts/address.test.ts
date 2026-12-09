import { expect, test } from 'bun:test'

import { studioLinkPath } from './address'

test('a place in words is the Studio path that shows it', () => {
  const paths: Record<string, string> = {
    project: '/project',
    crm: '/domain/crm',
    'crm.example.com': '/domain/crm.example.com',
    '@kernel': '/domain/@kernel',
    'crm/rules': '/domain/crm?lens=rules',
    'crm/class/Customer': '/domain/crm?lens=structure&select=class.Customer',
    'crm/action/Customer.archive': '/domain/crm?lens=behavior&select=function.Customer.archive',
    'crm/action/sendDigest': '/domain/crm?lens=behavior&select=function.sendDigest',
    'crm/policy/isOwner': '/domain/crm?lens=rules&select=policy.isOwner',
    'crm/view/dashboard': '/domain/crm?lens=views&select=view.dashboard',
    // a lens named reads the thing under it
    'crm/rules/class/Customer': '/domain/crm?lens=rules&select=class.Customer',
    'crm/behavior/class/Customer': '/domain/crm?lens=behavior&select=class.Customer',
    // a Studio path, as the Studio writes it
    '/domain/crm-0a1b2c3d/data?tab=access': '/domain/crm-0a1b2c3d/data?tab=access',
  }
  for (const [place, path] of Object.entries(paths))
    expect({ place, ...studioLinkPath(place) }).toEqual({ place, path })
})

test('a place that names nothing says why', () => {
  for (const place of [
    '',
    'crm/',
    'crm/table/Customer',
    'crm/class',
    'crm/class/',
    'crm/class/Customer/more',
    'crm/rules/structure',
    'crm/class/Cust omer',
    'crm/class/Customer?x',
    '//example.com/domain/crm',
    '/domain/crm x',
  ])
    expect({ place, ...studioLinkPath(place) }).toEqual({ place, error: expect.any(String) })
})
