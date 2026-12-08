/**
 * The questions the Data level answers, as its tabs name them. They are the Data level's own: a
 * Schema is read through lenses (`lenses/keys.ts`), data through these. In Build the data is the
 * Domain's datasets; in Live, the instance's own (`live/`).
 *
 * - Query: what the instance holds. Live only.
 * - Access: who may read what and do what. In Build, on a dataset, by which rule, as any of its
 *   identities; in Live, on the instance, as the identity View as chose, as the instance answers.
 * - Scenarios: the answers kept as expected, judged again whenever the Schema or the dataset
 *   changes. Build only: they are a dataset's.
 */

export const DATA_TABS = ['query', 'access', 'scenarios'] as const

export type DataTab = (typeof DATA_TABS)[number]

/** The tabs a dataset is read under, in Build: Query reads the instance itself (`live/`). */
export type DatasetTab = Exclude<DataTab, 'query'>

/** The tabs Live reads the instance under: Scenarios are a dataset's. */
export type LiveTab = Exclude<DataTab, 'scenarios'>

/**
 * Whether a tab reads anything in Build or in Live: `open`; `closed`, shown but not read (Query
 * without Live); `hidden`, not shown at all (Scenarios in Live, which has no dataset).
 */
export function dataTabIn(tab: DataTab, live: boolean): 'open' | 'closed' | 'hidden' {
  if (tab === 'query') return live ? 'open' : 'closed'
  if (tab === 'scenarios') return live ? 'hidden' : 'open'
  return 'open'
}

export interface DataTabName {
  id: DataTab
  label: string
  /** the question it answers */
  question: string
  /** its keyboard shortcut */
  shortcut: string
}

export const DATA_TAB_NAMES: readonly DataTabName[] = [
  {
    id: 'query',
    label: 'Query',
    question: 'What the instance holds, through the Domain’s Queries',
    shortcut: '1',
  },
  {
    id: 'access',
    label: 'Access',
    question: 'Who may read and do what, and by which rule',
    shortcut: '2',
  },
  {
    id: 'scenarios',
    label: 'Scenarios',
    question: 'What is expected to stay allowed or refused',
    shortcut: '3',
  },
]

export const isDataTab = (value: string | null | undefined): value is DataTab =>
  value !== null && value !== undefined && (DATA_TABS as readonly string[]).includes(value)
