/**
 * What the Studio shows, for `astrale studio status`: each page says what it shows when that
 * changes and when it comes to the front (`SESSION_ROUTES.shown`), and holds its events stream
 * open while it lives. The Studio shows what the page that spoke last says, of the pages still
 * open; nothing once none says. Each change is told once, on the channel (`shown`).
 */
import type { StudioShown } from '../../shared/contracts/launch'

export interface PageReports {
  /** a page's events stream opened; the returned function is its end, called once */
  opened(page: string): () => void
  /** what a page shows now; null while it shows no Project */
  shown(page: string, shown: StudioShown | null): void
}

/** The pages remembered, the ones that spoke longest ago forgotten first. */
const PAGES_KEPT = 64

export function pageReports(tell: (shown: StudioShown | null) => void): PageReports {
  /** the streams each page holds open */
  const open = new Map<string, number>()
  /** what each page said last, the page that spoke last at the end */
  const said = new Map<string, StudioShown | null>()
  let told = JSON.stringify(null)
  const settle = () => {
    let now: StudioShown | null = null
    for (const [page, shown] of said) if (open.has(page)) now = shown
    const text = JSON.stringify(now)
    if (text === told) return
    told = text
    tell(now)
  }
  return {
    opened(page) {
      open.set(page, (open.get(page) ?? 0) + 1)
      settle()
      let ended = false
      return () => {
        if (ended) return
        ended = true
        const left = (open.get(page) ?? 1) - 1
        if (left > 0) open.set(page, left)
        else open.delete(page)
        settle()
      }
    },
    shown(page, shown) {
      said.delete(page)
      said.set(page, shown)
      for (const oldest of said.keys()) {
        if (said.size <= PAGES_KEPT) break
        said.delete(oldest)
      }
      settle()
    },
  }
}
