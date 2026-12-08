/** `values` with `value` turned over: taken out when it is in, put in when it is not. */
export function toggled<T>(values: Iterable<T>, value: T): Set<T> {
  const next = new Set(values)
  if (!next.delete(value)) next.add(value)
  return next
}
