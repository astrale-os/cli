import type { IrCalendar } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { calendarSentence, cronOf, describeCalendar } from './schedule'

/** The canonical calendar a cron text lowers to, for the forms these tests write. */
function lower(cron: string): IrCalendar {
  const ranges = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 6],
  ] as const
  const fields = ['minute', 'hour', 'day', 'month', 'weekday'] as const
  const calendar: IrCalendar = {}
  cron.split(' ').forEach((text, index) => {
    const [minimum, maximum] = ranges[index]!
    const values = new Set<number>()
    for (const segment of text.split(',')) {
      const [base, step] = segment.split('/')
      const [low, high] =
        base === '*'
          ? [minimum, maximum]
          : base!.includes('-')
            ? base!.split('-').map(Number)
            : [Number(base), Number(base)]
      for (let value = low!; value <= high!; value += Number(step ?? 1)) values.add(value)
    }
    const sorted = [...values].sort((a, b) => a - b)
    if (sorted.length < maximum - minimum + 1) calendar[fields[index]!] = sorted
  })
  return calendar
}

describe('cron text', () => {
  test('renders a calendar as the Kernel DSL does', () => {
    for (const cron of [
      '* * * * *',
      '0 9 * * *',
      '*/15 * * * *',
      '30 8 * * 1',
      '0 9 * * 1-5',
      '0 0 1 * *',
      '5,35 */6 * * *',
      '0 9-17/2 * * *',
      '0 0 1 */3 *',
      '0 12 * * 0,6',
      '7,19 3 1-5 * *',
    ]) {
      expect(cronOf(lower(cron))).toBe(cron)
    }
  })
})

describe('schedule sentence', () => {
  test.each([
    ['* * * * *', 'Every minute'],
    ['*/15 * * * *', 'Every 15 min'],
    ['*/5 * * * 1-5', 'Every 5 min on weekdays'],
    ['*/15 9-17 * * 1-5', 'Every 15 min, 09:00 to 17:45 on weekdays'],
    ['0 * * * *', 'Every hour'],
    ['5 * * * *', 'Every hour at :05'],
    ['0 */6 * * *', 'Every 6 hours'],
    ['30 */2 * * *', 'Every 2 hours at :30'],
    ['0 9-17 * * 1-5', 'Every hour, 09:00 to 17:00 on weekdays'],
    // a stepped or ranged hour or minute: the cadence, from its first time to its last
    ['0 8-20/3 * * *', 'Every 3 hours, 08:00 to 20:00'],
    ['0 9-18/3 * * 1-5', 'Every 3 hours, 09:00 to 18:00 on weekdays'],
    ['0 */5 * * *', 'Every 5 hours, 00:00 to 20:00'], // 5 hours do not divide the day
    ['30 1-23/2 * * *', 'Every 2 hours, 01:30 to 23:30'],
    ['* 9 * * *', 'Every minute, 09:00 to 09:59'],
    ['* 9-17 * * *', 'Every minute, 09:00 to 17:59'],
    ['*/7 9 * * *', 'Every 7 min, 09:00 to 09:56'],
    ['10-50/20 9 * * *', 'Every 20 min, 09:10 to 09:50'],
    ['*/20 9-17 * * *', 'Every 20 min, 09:00 to 17:40'],
    ['15,45 * * * *', 'Every 30 min, 00:15 to 23:45'],
    ['0 9 * * *', 'Every day at 09:00'],
    ['0 9,17 * * *', 'Every day at 09:00 and 17:00'],
    ['0,30 9 * * *', 'Every day at 09:00 and 09:30'],
    ['30 8 * * 1', 'Mondays at 08:30'],
    ['0 9 * * 1-5', 'Weekdays at 09:00'],
    ['0 10 * * 0,6', 'Weekends at 10:00'],
    ['0 7 * * 1,4', 'Mondays and Thursdays at 07:00'],
    ['0 7 * * 1,3,5', 'Mon, Wed and Fri at 07:00'],
    ['0 7 * * 1-4', 'Mon to Thu at 07:00'],
    ['0 0 1 * *', 'Monthly on the 1st at 00:00'],
    ['0 6 1,15 * *', 'Monthly on the 1st and 15th at 06:00'],
    ['0 6 22 * *', 'Monthly on the 22nd at 06:00'],
    ['0 6 13 * *', 'Monthly on the 13th at 06:00'],
    ['0 0 1 1 *', 'Yearly on Jan 1 at 00:00'],
    ['0 0 1 1,4,7,10 *', 'On the 1st of Jan, Apr, Jul and Oct at 00:00'],
    ['0 9 * 12 *', 'Every day in Dec at 09:00'],
    ['0 9 * 12 1', 'Mondays in Dec at 09:00'],
    ['0 * 1 * *', 'Every hour on the 1st'],
  ])('%s reads "%s"', (cron, sentence) => {
    expect(calendarSentence(lower(cron))).toBe(sentence)
  })

  test('a calendar no sentence covers reads as its cron text', () => {
    for (const cron of [
      '*/7 * * * *', // the gap across the hour is not 7 minutes
      '*/7 9-17 * * *',
      '0-29 9-17 * * *', // a run of minutes in each of several hours
      '0 9 1-22/7 * *',
      '0 9 * 1-6 *',
      '*/20 9,17 * * *',
      '0 2 1,15 * 1-5', // days of the month and weekdays, which the DSL never accepts together
    ]) {
      const calendar = lower(cron)
      expect(calendarSentence(calendar)).toBeNull()
      expect(describeCalendar(calendar)).toBe(cron)
    }
  })

  test('the forms it covers say the days the cron text names', () => {
    expect(describeCalendar(lower('0 9 * * 1-5'))).toBe('Weekdays at 09:00')
    expect(describeCalendar(lower('0 9 * * 0'))).toBe('Sundays at 09:00')
  })
})
