/** The pictogram each built-in glyph draws, on the canvas and in the Index alike. */

import {
  AppWindow,
  Box,
  CircleDashed,
  ClipboardCheck,
  Clock,
  Eye,
  File,
  Fingerprint,
  Globe,
  KeyRound,
  Layers,
  ListChecks,
  ListTodo,
  type LucideIcon,
  PencilLine,
  Plug,
  Repeat2,
  Ruler,
  Search,
  ShieldCheck,
  Spline,
  Waypoints,
  Workflow,
  Zap,
} from 'lucide-react'

import type { LensOptionIcon, SceneGlyph } from '../scene/types'

export const GLYPHS: Record<SceneGlyph, LucideIcon> = {
  class: Box,
  relationship: Spline,
  // a callable's kind; one whose kind nothing tells wears none
  action: Zap,
  // a run that goes from step to step; `Workflow` is the call's (`OP_GLYPHS`)
  workflow: Waypoints,
  schedule: Clock,
  mutation: PencilLine,
  integration: Plug,
  identity: Fingerprint,
  view: AppWindow,
  module: Layers,
  policy: ShieldCheck,
  constraint: ListChecks,
  precondition: ClipboardCheck,
  scenario: ListTodo,
  query: Search,
  measure: Ruler,
  // what another attempt of an Integration operation may do (`RETRY_MARKS`)
  keyed: KeyRound,
  repeats: Repeat2,
  file: File,
}

/**
 * The colour a glyph keeps wherever it is drawn, whatever its box's own hue: an identity reads as
 * one on any card, row or chip. None for a glyph that wears the hue of what it stands in.
 */
export const GLYPH_COLOR: Partial<Record<SceneGlyph, string>> = {
  identity: 'var(--color-identity)',
  schedule: 'var(--color-trigger)',
}

/** The pictogram each lens option's toggle wears: what turning it on draws. */
export const OPTION_GLYPHS: Record<LensOptionIcon, LucideIcon> = {
  domains: Globe,
  unwritten: CircleDashed,
  mutations: PencilLine,
  reads: Eye,
  calls: Workflow,
}
