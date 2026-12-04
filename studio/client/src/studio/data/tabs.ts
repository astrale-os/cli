/**
 * The questions the Data level answers about a dataset, as its tabs name them. They are the Data
 * level's own: a Schema is read through lenses (`lenses/keys.ts`), a dataset through these.
 *
 * - Query: what the instance holds, in Live (`live/`): a dataset is read under the other two.
 * - Access: who may read what and do what on it, by which rule, as any of its identities.
 * - Scenarios: the answers kept as expected, judged again whenever the Schema or the dataset changes.
 */

export const DATA_TABS = ['query', 'access', 'scenarios'] as const

export type DataTab = (typeof DATA_TABS)[number]

/** The tabs a dataset is read under: Query reads the instance itself (`live/`). */
export type DatasetTab = Exclude<DataTab, 'query'>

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
