/**
 * What the Project level remembers: Build or Live, the instance each Project is read Live on, whom
 * Live is to be viewed as (chosen, not applied yet: Live reads as the root), whether the Projects
 * home is open, and what the Publish dialog was opened for.
 */

import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Mode = 'build' | 'live'

/** An Identity of the instance Live is viewed as, as the identity finder chose it. */
export interface Viewer {
  id: string
  name: string
  /** its concrete Class */
  class: string
  /** a person's, drawn round; a group, a Role or a service account is drawn square */
  round: boolean
}

interface ProjectView {
  mode: Mode
  /** the instance each Project is read Live on, by the Project's folder */
  instances: Record<string, string>
  /** whom Live is to be viewed as; reads stay the root's until viewing as someone is applied */
  viewer?: Viewer
  /** the Projects home is on screen */
  home: boolean
  /** the Publish dialog is open: for every Domain to publish, or for one (with what it needs) */
  publishing: false | { only?: string }
  setMode: (mode: Mode) => void
  /** remembers the Project's instance, and reads it */
  goLive: (root: string, instance: string) => void
  viewAs: (viewer: Viewer | undefined) => void
  setHome: (home: boolean) => void
  openPublish: (only?: string) => void
  closePublish: () => void
}

export const useProjectView = create<ProjectView>()(
  persist(
    (set) => ({
      mode: 'build',
      instances: {},
      home: false,
      publishing: false,
      setMode: (mode) => set({ mode }),
      goLive: (root, instance) =>
        set((state) => ({
          mode: 'live',
          instances: { ...state.instances, [root]: instance },
          // who it was viewed as is the other instance's
          ...(state.instances[root] === instance ? {} : { viewer: undefined }),
        })),
      viewAs: (viewer) => set({ viewer }),
      setHome: (home) => set({ home }),
      openPublish: (only) => set({ publishing: only === undefined ? {} : { only } }),
      closePublish: () => set({ publishing: false }),
    }),
    {
      name: 'studio.project',
      partialize: ({ mode, instances }) => ({ mode, instances }),
    },
  ),
)
