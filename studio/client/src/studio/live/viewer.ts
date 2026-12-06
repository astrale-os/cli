/**
 * How long Live views an instance as someone: until View as is cleared, another identity or another
 * instance is chosen, or the page goes. Each time, the identity's session on the server is released
 * at once (`releaseReader`), so its credential lives no longer than the choice.
 */

import type { LiveReader } from '@shared/contracts/live'

import { useEffect } from 'react'

import { useProjectView, type Viewer } from '../project/store'
import { releaseReader } from './sources'

const readerOf = (viewer: Viewer): LiveReader => ({ instance: viewer.instance, as: viewer.id })

/** Releases each identity Live stops viewing as. Mounted once, at the page's root. */
export function useViewerRelease(): void {
  useEffect(() => {
    const unsubscribe = useProjectView.subscribe((state, previous) => {
      const was = previous.viewer
      if (was && (state.viewer?.id !== was.id || state.viewer.instance !== was.instance))
        releaseReader(readerOf(was))
    })
    // the choice is the page's alone: a page that goes leaves no one viewed as
    const leave = () => {
      const { viewer } = useProjectView.getState()
      if (viewer) releaseReader(readerOf(viewer))
    }
    window.addEventListener('pagehide', leave)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', leave)
    }
  }, [])
}
