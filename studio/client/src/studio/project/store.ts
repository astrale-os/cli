/**
 * What the Project prototype remembers: Build or Live, the instance each Project is read Live on,
 * who Live is viewed as, whether the Projects home is open, and — until the page is reloaded —
 * the versions Publish was pressed for, which are published nowhere, and the Dataset each instance
 * was last imported or reset to, which none was.
 */

import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import type { Seed } from './fixtures'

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
  /** who Live is viewed as; none reads as the instance's root */
  viewer?: Viewer
  /** the Projects home is on screen */
  home: boolean
  publishing: boolean
  /** Domain id → the version Publish was pressed for */
  published: Record<string, string>
  /** instance → the Dataset Import or Reset was pressed for */
  seeds: Record<string, Seed>
  setMode: (mode: Mode) => void
  /** remembers the Project's instance, and reads it */
  goLive: (root: string, instance: string) => void
  viewAs: (viewer: Viewer | undefined) => void
  setHome: (home: boolean) => void
  setPublishing: (publishing: boolean) => void
  markPublished: (versions: Record<string, string>) => void
  setSeed: (instance: string, seed: Seed) => void
}

export const useProjectView = create<ProjectView>()(
  persist(
    (set) => ({
      mode: 'build',
      instances: {},
      home: false,
      publishing: false,
      published: {},
      seeds: {},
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
      setPublishing: (publishing) => set({ publishing }),
      markPublished: (versions) =>
        set((state) => ({ published: { ...state.published, ...versions } })),
      setSeed: (instance, seed) =>
        set((state) => ({ seeds: { ...state.seeds, [instance]: seed } })),
    }),
    {
      name: 'studio.project',
      partialize: ({ mode, instances }) => ({ mode, instances }),
    },
  ),
)
