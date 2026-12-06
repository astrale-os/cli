import { describe, expect, test } from 'bun:test'

import { labelLines, linesApart, nameParts, sublabelRoom, wholeLines } from './label-lines'

/** One unit per character. */
const chars = (text: string) => text.length

describe('an Index name in its lines', () => {
  test('breaks between the words of a name', () => {
    expect(nameParts('ownsOrBelongsToProject')).toEqual(['owns', 'Or', 'Belongs', 'To', 'Project'])
    expect(nameParts('policy.mayRead_ticket')).toEqual(['policy.', 'may', 'Read_', 'ticket'])
    expect(nameParts('Admin → Issues')).toEqual(['Admin ', '→ ', 'Issues'])
    expect(nameParts('shell:Role')).toEqual(['shell:', 'Role'])
    expect(nameParts('Weekdays at 07:00')).toEqual(['Weekdays ', 'at ', '07:00'])
  })

  test('reads whole on one line where it fits, else on up to three, then ends with "…"', () => {
    expect(labelLines('mayReadTicket', 20, chars)).toEqual(['mayReadTicket'])
    expect(labelLines('ownsOrBelongsToProject', 13, chars)).toEqual(['ownsOrBelongs', 'ToProject'])
    expect(labelLines('mayManageEveryInvoiceOfTheFleet', 12, chars)).toEqual([
      'mayManage',
      'EveryInvoice',
      'OfTheFleet',
    ])
    const long = labelLines('mayManageEveryInvoiceOfTheFleetAndItsHosts', 12, chars)
    expect(long).toEqual(['mayManage', 'EveryInvoice', 'OfTheFleet…'])
    // Never cut in its middle: only the last line may end early.
    for (const line of long.slice(0, -1)) expect(line).not.toContain('…')
    for (const line of long) expect(line.length).toBeLessThanOrEqual(12)
  })

  test('whole, it takes as many lines as it needs', () => {
    expect(wholeLines('mayManageEveryInvoiceOfTheFleet', 12, chars)).toEqual([
      'mayManage',
      'EveryInvoice',
      'OfTheFleet',
    ])
  })

  test('two names that would read alike each read whole', () => {
    const entries = [
      { name: 'mayManageEveryInvoiceOfTheFleetAndItsHosts', room: 12 },
      { name: 'mayManageEveryInvoiceOfTheFleetAndItsRacks', room: 12 },
      { name: 'mayReadTicket', room: 20 },
    ]
    const lines = linesApart(entries, chars)
    expect(lines[0]).toEqual(['mayManage', 'EveryInvoice', 'OfTheFleet', 'AndItsHosts'])
    expect(lines[1]).toEqual(['mayManage', 'EveryInvoice', 'OfTheFleet', 'AndItsRacks'])
    expect(lines[2]).toEqual(['mayReadTicket'])
    expect(new Set(lines.map((each) => each.join('\n'))).size).toBe(entries.length)
  })
})

describe('a sublabel beside an Index name', () => {
  test('whole where both fit', () => {
    expect(sublabelRoom(70, 100, 180)).toBe(70)
  })

  test('cut by up to a third before the name breaks', () => {
    // "Issues application  on every page" a little short of room: the sublabel gives the rest
    expect(sublabelRoom(75, 115, 180)).toBe(65)
  })

  test('past a third, at most 40 % of the row, the name on its lines', () => {
    expect(sublabelRoom(75, 150, 180)).toBe(72)
    expect(sublabelRoom(40, 170, 180)).toBe(40)
  })
})
