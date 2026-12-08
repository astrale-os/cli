/**
 * The Project level's marks. Wherever the map marks something the page wears the same mark: a
 * Domain its card's icon; a dependency's verdict its link's tone (`verdictTone`), as a badge the map's badge colours paint
 * (`TONE_CHIP`); what became of a Key of the Schema the tone of the Schema's verb that would do
 * it — added creates, removed deletes, changed updates; and a Key its Schema mark — a Class its
 * icon in its module's hue, a property, a method, a function, a Policy, an Integration their
 * section's glyph and hue.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { BUILD_SOURCE } from '@shared/contracts/source'
import { parseClassRefKey } from '@shared/schema/identity'
import { useQuery } from '@tanstack/react-query'
import {
  BellRing,
  CloudUpload,
  FileDiff,
  FolderGit2,
  Library,
  Milestone,
  Package,
  Scale,
  Server,
} from 'lucide-react'
import { createContext, useContext } from 'react'

import { api } from '@/lib/api'
import { bundleQueryOptions } from '@/lib/domain-queries'
import { cn } from '@/lib/utils'

import { GLYPHS } from '../canvas/glyphs'
import { DomainIcon } from '../domain-icon'
import { ClassGlyph, type SectionKind, type SectionMark, SectionGlyph } from '../inspector/marks'
import { classLink } from '../inspector/structure'
import { keyWords } from './words'

/**
 * The icon each Domain of the Project level declares, by origin (`domainIconsOf`): provided
 * once by the level, read wherever a page names a Domain.
 */
export const DomainIcons = createContext<ReadonlyMap<string, string>>(new Map())

/**
 * A Domain as the map draws its card: the icon its Schema declares, a filler without one, the
 * Kernel by its own mark.
 */
export function DomainGlyph({
  origin,
  outside = false,
  className,
}: {
  /** the Domain named, drawn by the icon its Schema declares (`DomainIcons`) */
  origin: string
  outside?: boolean
  className?: string
}) {
  const svg = useContext(DomainIcons).get(origin)
  return (
    <span data-domain-mark={outside ? 'outside' : 'workspace'} className="contents">
      <DomainIcon
        origin={origin}
        {...(svg === undefined ? {} : { svg })}
        className={cn('h-3.5 w-3.5 align-[-0.15em]', className)}
      />
    </span>
  )
}

/** The section a Key's kind is listed in on the Schema, which gives it its glyph and hue. */
const KEY_SECTIONS: Partial<Record<string, SectionKind>> = {
  property: 'properties',
  Policy: 'policies',
  Integration: 'integrations',
}

/**
 * A Key's mark: a Class its icon in its module's hue where `bundle` — the Schema it is read in —
 * defines it, the Class glyph where it does not; any other kind its section's glyph; none for a
 * kind the Schema gives no mark.
 */
export function KeyGlyph({ subject, bundle }: { subject: string; bundle?: StudioSchemaBundle }) {
  const words = keyWords(subject)
  if (words.noun === 'Class') {
    const ref = parseClassRefKey(subject)
    const link =
      bundle && ref ? classLink(bundle, ref) : { target: subject, name: words.name, open: false }
    return (
      <span data-key-mark="Class" className="inline-flex shrink-0 self-center">
        <ClassGlyph link={link} className="h-3.5 w-3.5" />
      </span>
    )
  }
  const kind = KEY_SECTIONS[words.noun]
  return kind ? <SectionGlyph kind={kind} /> : null
}

/**
 * The Schema a Domain's Keys are marked by, as every reader holds it: read at background priority,
 * and only by a line that marks a Key, so a page pays for no Schema it shows nothing of; none
 * for no Domain (`''`). The Keys are a change of the Draft against what is published, so they are
 * marked by the Draft's Schema in both modes.
 */
export function useMarkingBundle(domainId: string): StudioSchemaBundle | undefined {
  return useQuery({
    ...bundleQueryOptions(domainId, BUILD_SOURCE),
    queryFn: () => api.bundle(domainId, BUILD_SOURCE, 'background'),
    enabled: domainId !== '',
  }).data
}

/**
 * The Project pages' sections, each marked by what it lists in the hue the map gives that: the
 * Domains a Domain card's glyph, in the Project's tone or muted outside it; the dependencies a
 * link's glyph; a Publication a package. A section whose hue is a judgement takes it from the
 * judgement (`toned`): a standing its badge's, the changes their highest bump's, links their
 * verdicts'.
 */
export const WORKSPACE_SECTIONS = {
  standing: { glyph: Milestone, tone: 'muted' },
  changes: { glyph: FileDiff, tone: 'muted' },
  publish: { glyph: CloudUpload, tone: 'create' },
  environment: { glyph: Server, tone: 'muted' },
  dependencies: { glyph: GLYPHS.relationship, tone: 'edge' },
  verdicts: { glyph: Scale, tone: 'muted' },
  published: { glyph: Package, tone: 'node' },
  publications: { glyph: Package, tone: 'muted' },
  attention: { glyph: BellRing, tone: 'warning' },
  domains: { glyph: GLYPHS.module, tone: 'node' },
  others: { glyph: GLYPHS.module, tone: 'muted' },
  registry: { glyph: Library, tone: 'muted' },
  folder: { glyph: FolderGit2, tone: 'muted' },
} as const satisfies Record<string, SectionMark>
