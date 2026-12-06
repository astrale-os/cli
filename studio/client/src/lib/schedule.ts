/**
 * A schedule's calendar, said two ways: the cron text it lowers from, as the Kernel's DSL renders
 * it, and a short sentence for the forms people write ("Every day at 09:00", "Every 15 min",
 * "Every 3 hours, 08:00 to 20:00", "Mondays at 08:30"). A calendar no sentence covers reads as
 * its cron text.
 */
import type { IrCalendar } from '@shared/contracts/schema'

type Field = keyof IrCalendar

/** The fields in cron order, each with its inclusive range. */
const FIELDS: readonly { field: Field; minimum: number; maximum: number }[] = [
  { field: 'minute', minimum: 0, maximum: 59 },
  { field: 'hour', minimum: 0, maximum: 23 },
  { field: 'day', minimum: 1, maximum: 31 },
  { field: 'month', minimum: 1, maximum: 12 },
  { field: 'weekday', minimum: 0, maximum: 6 },
]

/**
 * The cron text of a calendar, as the Kernel's DSL renders it: `*` for an absent field, `*\/n` or
 * `a-b/n` for an arithmetic progression of three values or more, else a comma list in which three
 * consecutive values or more read `a-b`.
 */
export function cronOf(calendar: IrCalendar): string {
  return FIELDS.map(({ field, minimum, maximum }) => {
    const values = calendar[field]
    if (values === undefined || values.length === 0) return '*'
    const first = values[0]!
    const last = values.at(-1)!
    const stride = values.length >= 3 ? values[1]! - first : 0
    if (stride >= 2 && values.every((value, index) => value === first + index * stride)) {
      return first === minimum && last + stride > maximum
        ? `*/${stride}`
        : `${first}-${last}/${stride}`
    }
    const items: string[] = []
    for (let start = 0; start < values.length;) {
      let end = start
      while (values[end + 1] === values[end]! + 1) end++
      if (end - start >= 2) items.push(`${values[start]}-${values[end]}`)
      else items.push(...values.slice(start, end + 1).map(String))
      start = end + 1
    }
    return items.join(',')
  }).join(' ')
}

/** The calendar said in a few words, or its cron text when no sentence covers it. */
export function describeCalendar(calendar: IrCalendar): string {
  return calendarSentence(calendar) ?? cronOf(calendar)
}

/**
 * The calendar said in a few words, when it has a common form: a cadence within the day or the
 * times it fires at, on every day, some weekdays, some days of the month, or in some months.
 * Null for any other.
 */
export function calendarSentence(calendar: IrCalendar): string | null {
  const time = timeOfDay(calendar)
  const days = daysOf(calendar)
  if (time === null || days === null) return null
  if ('at' in time) return `${days.lead ?? 'Every day'} at ${time.at}`
  return days.trail === undefined ? time.every : `${time.every} ${days.trail}`
}

/** When in a day a calendar fires: a cadence, or a few times of day. */
type TimeOfDay = { every: string } | { at: string }

const MOST_TIMES = 3
const MINUTES_IN_A_DAY = 24 * 60

function timeOfDay({ minute, hour }: IrCalendar): TimeOfDay | null {
  const minutes = minute ?? span(0, 59)
  // each time it fires in a day, in minutes from midnight, in order
  const times = (hour ?? span(0, 23)).flatMap((h) => minutes.map((m) => h * 60 + m))
  const every = cadenceOf(times)
  if (every !== null) return { every }
  return times.length > MOST_TIMES ? null : { at: listed(times.map(clock)) }
}

/**
 * Three times or more that keep one gap, said as that cadence: round the clock when the gap holds
 * across midnight too ("Every 15 min", "Every 2 hours at :30"), else from the first time to the
 * last ("Every 3 hours, 08:00 to 20:00", "Every minute, 09:00 to 09:59"). Null for any
 * other times, such as every 7th minute of each hour, whose gap is not 7 minutes across the hour.
 */
function cadenceOf(times: readonly number[]): string | null {
  const first = times[0]!
  const last = times.at(-1)!
  const gap = times.length >= 3 ? times[1]! - first : 0
  if (gap === 0 || !times.every((time, index) => time === first + index * gap)) return null
  // one minute in each hour named keeps a gap of whole hours, several minutes one under an hour
  const every =
    gap === 1
      ? 'Every minute'
      : gap < 60
        ? `Every ${gap} min`
        : gap === 60
          ? 'Every hour'
          : `Every ${gap / 60} hours`
  if (last + gap - first === MINUTES_IN_A_DAY) {
    if (first === 0) return every
    if (gap >= 60 && first < 60) return `${every} at :${pad(first)}`
  }
  return `${every}, ${clock(first)} to ${clock(last)}`
}

/** Every value from `low` through `high`. */
function span(low: number, high: number): number[] {
  return Array.from({ length: high - low + 1 }, (_, index) => low + index)
}

/** The first and last value of three consecutive values or more. */
function runOf(values: readonly number[]): [number, number] | null {
  return values.length >= 3 && values.every((value, index) => value === values[0]! + index)
    ? [values[0]!, values.at(-1)!]
    : null
}

/**
 * Which days a calendar fires on, said to lead a sentence ("Mondays", "Monthly on the 1st") and to
 * trail a cadence ("on Mondays", "on the 1st"). Both absent for every day; null when too many to
 * say.
 */
interface Days {
  lead?: string
  trail?: string
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const
const MOST_DAYS = 3
const MOST_MONTHS = 4

function daysOf({ day, month, weekday }: IrCalendar): Days | null {
  // The DSL never accepts both; a calendar that has them is not said, rather than half said.
  if (day !== undefined && weekday !== undefined) return null
  if (month !== undefined && month.length > MOST_MONTHS) return null
  if (day !== undefined && day.length > MOST_DAYS) return null
  const months = month === undefined ? undefined : listed(month.map((m) => MONTHS[m - 1]!))
  if (weekday !== undefined) {
    const named = weekdaysNamed(weekday)
    const inMonths = months === undefined ? '' : ` in ${months}`
    return { lead: `${named}${inMonths}`, trail: `on ${lowerFirst(named)}${inMonths}` }
  }
  if (day !== undefined) {
    const ordinals = listed(day.map(ordinal))
    if (month === undefined)
      return { lead: `Monthly on the ${ordinals}`, trail: `on the ${ordinals}` }
    if (month.length === 1) {
      const dates = `${months} ${listed(day.map(String))}`
      return { lead: `Yearly on ${dates}`, trail: `on ${dates}` }
    }
    return { lead: `On the ${ordinals} of ${months}`, trail: `on the ${ordinals} of ${months}` }
  }
  return months === undefined ? {} : { lead: `Every day in ${months}`, trail: `in ${months}` }
}

/** Some weekdays, named: "Weekdays", "Weekends", "Mondays and Thursdays", "Mon to Thu". */
function weekdaysNamed(values: readonly number[]): string {
  const key = values.join(',')
  if (key === '1,2,3,4,5') return 'Weekdays'
  if (key === '0,6') return 'Weekends'
  if (values.length <= 2) return listed(values.map((value) => `${WEEKDAYS[value]}s`))
  const short = (value: number) => WEEKDAYS[value]!.slice(0, 3)
  const run = runOf(values)
  return run === null ? listed(values.map(short)) : `${short(run[0])} to ${short(run[1])}`
}

function ordinal(value: number): string {
  const tens = value % 100
  const suffix =
    tens >= 11 && tens <= 13
      ? 'th'
      : value % 10 === 1
        ? 'st'
        : value % 10 === 2
          ? 'nd'
          : value % 10 === 3
            ? 'rd'
            : 'th'
  return `${value}${suffix}`
}

/** "a", "a and b", "a, b and c". */
function listed(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

/** A time of day, given in minutes from midnight. */
function clock(time: number): string {
  return `${pad(Math.floor(time / 60))}:${pad(time % 60)}`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function lowerFirst(text: string): string {
  return /^Week(days|ends)$/.test(text) ? text.toLowerCase() : text
}
