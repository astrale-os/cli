/** The pictogram each built-in glyph draws, on the canvas and in the Index alike. */

import {
  AppWindow,
  Ban,
  Box,
  CircleCheck,
  CircleDashed,
  ClipboardCheck,
  Clock,
  Diamond,
  Eye,
  File,
  Fingerprint,
  Globe,
  House,
  Key,
  KeyRound,
  Layers,
  ListChecks,
  ListTodo,
  type LucideIcon,
  PanelTop,
  PencilLine,
  Play,
  Plug,
  Repeat2,
  Ruler,
  Search,
  ShieldCheck,
  Spline,
  Stamp,
  Workflow,
  Zap,
} from 'lucide-react'

import type { LensOptionIcon, SceneGlyph } from '../scene/types'

export const GLYPHS: Record<SceneGlyph, LucideIcon> = {
  class: Box,
  relationship: Spline,
  // a callable's kind; one whose kind nothing tells wears none
  action: Zap,
  // two steps joined by a line, the mark a Workflow wears everywhere; calling wears `CALL_GLYPH`
  workflow: Workflow,
  schedule: Clock,
  mutation: PencilLine,
  integration: Plug,
  identity: Fingerprint,
  view: AppWindow,
  start: House,
  frame: PanelTop,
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
  constant: Diamond,
  // what a deployment binds for a Runtime: never `keyed`, the key of an operation's retry
  environment: Key,
  // a Role: the key its holders hold, as a rule's reading names it (`scene/role-word`)
  role: KeyRound,
  // who may grant and revoke a Role: a stamp, lighter than the line a member draws
  grant: Stamp,
  // a rule written as a constant: `true` allows, `false` denies; each in its standing's hue
  allow: CircleCheck,
  deny: Ban,
}

/**
 * The colour a glyph keeps wherever it is drawn, whatever its box's own hue: an identity reads as
 * one on any card, row or chip. None for a glyph that wears the hue of what it stands in.
 */
export const GLYPH_COLOR: Partial<Record<SceneGlyph, string>> = {
  identity: 'var(--color-identity)',
  schedule: 'var(--color-trigger)',
}

/**
 * What calling wears wherever it is said: a Policy's call column, a Calls section, the toggle that
 * draws calls. Never a Workflow's (`GLYPHS.workflow`): a call may run an Action as well.
 */
export const CALL_GLYPH: LucideIcon = Play

/** The pictogram each lens option's toggle wears: what turning it on draws. */
export const OPTION_GLYPHS: Record<LensOptionIcon, LucideIcon> = {
  domains: Globe,
  unwritten: CircleDashed,
  mutations: PencilLine,
  reads: Eye,
  calls: CALL_GLYPH,
}
