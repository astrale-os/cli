/**
 * Telemetry contracts. One CLI invocation = one appended event; one session =
 * one directory under `~/.astrale/sessions/`.
 */

/** One CLI invocation, one JSON line in events.jsonl. */
export type TelemetryEvent = {
  /** Envelope version. */
  v: 1
  /** ISO timestamp at process start. */
  ts: string
  /** argv after the binary name, secrets redacted (see redact.ts). */
  argv: string[]
  exitCode: number
  durationMs: number
  /** Error class name when the command threw (AstraleError code preferred). */
  errorName?: string
  cwd: string
  /** Workspace root the session is bucketed by (git root, else cwd). */
  root: string
  /** Which surface produced the event. */
  surface: 'cli'
}

/** Written once when a session directory is created. */
export type SessionMeta = {
  id: string
  root: string
  /** true when the id came from ASTRALE_SESSION (a surface owns the lifecycle). */
  explicit: boolean
  createdAt: string
}
