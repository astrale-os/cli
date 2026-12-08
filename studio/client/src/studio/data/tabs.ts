/**
 * The questions the Data level answers, as its tabs name them. They are the Data level's own: a
 * Schema is read through lenses (`lenses/keys.ts`), data through these. The data is a Live
 * instance's (`live/`): Build reads no data.
 *
 * - Query: what the instance holds.
 * - Access: who may read what and do what on the instance, as the identity View as chose, as the
 *   instance answers.
 */

export const DATA_TABS = ['query', 'access'] as const

export type DataTab = (typeof DATA_TABS)[number]

interface DataTabName {
  id: DataTab
  label: string
  /** the question it answers */
  question: string
}

export const DATA_TAB_NAMES: readonly DataTabName[] = [
  {
    id: 'query',
    label: 'Query',
    question: 'What the instance holds, through the Domain’s Queries',
  },
  { id: 'access', label: 'Access', question: 'Who may read and do what, and by which rule' },
]

export const isDataTab = (value: string | null | undefined): value is DataTab =>
  value !== null && value !== undefined && (DATA_TABS as readonly string[]).includes(value)
