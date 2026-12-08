/**
 * What the canvas remembers outside the selection: what the pointer is over, the step of the
 * walk drawn that a panel points at, which groups are collapsed, the isolated neighbourhood,
 * and each lens's options. The selection itself stays in the Studio's store — ⌘K, reveal and comments
 * share it.
 */

import { create } from 'zustand'

import type { LensOptions } from '../scene/types'

interface CanvasState {
  /** the box, chip, trunk or link under the pointer — or under the Index's pointer */
  hovered: string | null
  /** the step of the walk drawn that the stage points at: its chips stand out, the others dim */
  step: number | null
  /** collapsed groups per `<domain>:<lens>`; absent means the scene's default */
  collapsed: Record<string, readonly string[]>
  /** the id `F` isolated, per `<domain>:<lens>` */
  isolated: Record<string, string>
  options: Record<string, LensOptions>
  setHovered: (id: string | null) => void
  setStep: (step: number | null) => void
  setCollapsed: (scope: string, groups: readonly string[]) => void
  setIsolated: (scope: string, id: string | null) => void
  setOption: (lens: string, option: string, value: boolean) => void
}

export const useCanvas = create<CanvasState>((set) => ({
  hovered: null,
  step: null,
  collapsed: {},
  isolated: {},
  options: {},
  setHovered: (hovered) => set((state) => (state.hovered === hovered ? {} : { hovered })),
  setStep: (step) => set((state) => (state.step === step ? {} : { step })),
  setCollapsed: (scope, groups) =>
    set((state) => ({ collapsed: { ...state.collapsed, [scope]: groups } })),
  setIsolated: (scope, id) =>
    set((state) => {
      const { [scope]: _left, ...rest } = state.isolated
      return { isolated: id ? { ...rest, [scope]: id } : rest }
    }),
  setOption: (lens, option, value) =>
    set((state) => ({
      options: { ...state.options, [lens]: { ...state.options[lens], [option]: value } },
    })),
}))
