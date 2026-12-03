/**
 * The link to the process that started this one, and how its end is noticed.
 *
 * A Studio started by an app must not outlive it, even when the app cannot say goodbye (a crash,
 * a SIGKILL). Two facts survive any such end: a pipe the parent holds is closed by the system,
 * and the orphan is handed to another parent. `astrale studio --embedded` watches the pipe its
 * app holds on its stdin and its own parent pid. The server it launches watches the private
 * channel `astrale studio` holds (fd 3), and under `--embedded` the app's stdin as well, which it
 * inherits: a supervisor killed before the server is ready cannot pass the app's end along, so
 * the server hears it from the app directly. Tests hand a fake link instead.
 */
import { createReadStream } from 'node:fs'

/** A watch on the parent: `gone` is called once, when it is gone, unless stopped before. */
export interface ParentLink {
  watch(gone: (why: string) => void): () => void
}

/** No parent to watch: a Studio run from a terminal is stopped from it. */
export const noParent: ParentLink = { watch: () => () => {} }

/** The parent is gone when the pipe it holds on `stream` closes. What it writes there is ignored. */
export function pipeLink(stream: NodeJS.ReadableStream, said: string): ParentLink {
  return {
    watch(gone) {
      let watching = true
      const end = () => {
        if (!watching) return
        watching = false
        gone(said)
      }
      const ignore = () => {}
      stream.on('data', ignore)
      stream.once('end', end)
      stream.once('close', end)
      stream.once('error', end)
      stream.resume()
      return () => {
        watching = false
        stream.off('data', ignore)
        stream.off('end', end)
        stream.off('close', end)
        stream.off('error', end)
        stream.pause()
        // a paused stdin still holds the event loop: let the process end when nothing else does
        ;(stream as { unref?: () => void }).unref?.()
      }
    },
  }
}

/**
 * The parent is gone when this process is handed to another one: the system re-parents an
 * orphan, so the parent pid changes. Polled, since no signal says so on every system.
 */
export function parentPidLink(
  options: { parentPid?: () => number; intervalMs?: number } = {},
): ParentLink {
  const parentPid = options.parentPid ?? (() => process.ppid)
  return {
    watch(gone) {
      const first = parentPid()
      const timer = setInterval(() => {
        const now = parentPid()
        if (now === first) return
        clearInterval(timer)
        gone(`its parent process ${first} ended`)
      }, options.intervalMs ?? 500)
      timer.unref?.()
      return () => clearInterval(timer)
    },
  }
}

/** Gone as soon as any of `links` says so. */
export function eitherLink(...links: ParentLink[]): ParentLink {
  return {
    watch(gone) {
      let done = false
      const stops: Array<() => void> = []
      const stopAll = () => {
        for (const stop of stops.splice(0)) stop()
      }
      for (const link of links)
        stops.push(
          link.watch((why) => {
            if (done) return
            done = true
            stopAll()
            gone(why)
          }),
        )
      return () => {
        done = true
        stopAll()
      }
    },
  }
}

/** The app is gone when the pipe it holds on this process's stdin closes. */
export const stdinLink = (stream: NodeJS.ReadStream = process.stdin): ParentLink =>
  pipeLink(stream, 'its app closed stdin')

/** `astrale studio` is gone when its end of the private channel on `fd` closes. */
export const channelLink = (fd: number): ParentLink =>
  pipeLink(createReadStream('', { fd, autoClose: false }), 'astrale studio ended')

/** What a server watches: the channel `astrale studio` holds, and the app's stdin under `--embedded`. */
export interface ParentWatch {
  readonly stdin: boolean
  /** the private channel's descriptor */
  readonly channel?: number
}

/** The link a server watches, by what it was told. */
export function parentLinkOf(watch: ParentWatch): ParentLink {
  const links = [
    ...(watch.stdin ? [stdinLink()] : []),
    ...(watch.channel !== undefined ? [channelLink(watch.channel)] : []),
  ]
  return links.length === 0 ? noParent : eitherLink(...links)
}
