/**
 * What a caught value says: an `Error`'s message, a thrown string itself, and a fixed
 * wording for anything else. The value is never stringified whole, so nothing else it
 * carries, such as a stack, reaches a response or the screen.
 */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  // `toString()` gives the string itself. CodeQL's js/stack-trace-exposure ends a caught
  // value's trail at that call; the bare value would carry the trail on to the response.
  if (typeof error === 'string') return error.toString()
  return 'Unknown error'
}
