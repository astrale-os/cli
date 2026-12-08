/**
 * The Views lens: a page, in place of a canvas. It reads the model (`./model`) and draws it as
 * screens (`./screens-page`); another way to draw Views is another component over the same model,
 * swapped here.
 *
 * The selection is its address: `view.<slug>` shows that View, `page.<slug>:<page>` opens one of
 * its screens. A use opens on the lens that answers it: a Class on Structure, a callable or a
 * definition on Behavior.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { noCodeOf } from '@shared/contracts/source'
import { useCallback, useMemo } from 'react'

import { useAnatomy } from '@/lib/hooks'
import { useUI } from '@/lib/store'
import { viewAnchor } from '@/lib/views'

import { CodeProvider } from '../inspector/code'
import { openTarget } from '../inspector/parts'
import { pageId, parsePageId } from '../lenses/pages'
import { originShort } from '../lenses/structure'
import { viewsModelOf } from './model'
import { ScreensPage } from './screens-page'

/** What a Domain with no View says, by where its Schema comes from. */
const EMPTY = {
  published: 'The published Schema declares no View.',
  instance: 'The installed Schema declares no View.',
  none: 'This Domain declares no View: nothing here is shown to people.',
} as const

/** Whether a selection is the Views page's own address: a View or one of its screens. */
export const isViewsAddress = (id: string) =>
  id.startsWith(viewAnchor('')) || parsePageId(id) !== undefined

export function ViewsLens({
  bundle,
  domainId,
  selected,
}: {
  bundle: StudioSchemaBundle
  domainId: string
  /** the Domain's selection, if any */
  selected?: string
}) {
  const { data: anatomy } = useAnatomy(domainId)
  const model = useMemo(() => viewsModelOf(bundle, anatomy), [anatomy, bundle])
  const address = useMemo(() => {
    if (selected === undefined) return {}
    const page = parsePageId(selected)
    if (page !== undefined) return { view: page.slug, screen: page.page }
    return selected.startsWith(viewAnchor(''))
      ? { view: selected.slice(viewAnchor('').length) }
      : {}
  }, [selected])
  const onOpen = useCallback(
    (view: string, screen?: string) =>
      useUI
        .getState()
        .selectClass(screen === undefined ? viewAnchor(view) : pageId(view, screen), domainId),
    [domainId],
  )
  const onUse = useCallback(
    (target: { lens: 'structure' | 'behavior'; id: string }) => {
      useUI.getState().setLens(target.lens)
      openTarget(target.id, domainId)
    },
    [domainId],
  )
  const noCode = noCodeOf(bundle)
  return (
    <CodeProvider
      domainId={domainId}
      {...(bundle.ir === null ? {} : { domain: originShort(bundle.ir.domain) })}
      readable={bundle.ir !== null && noCode === undefined}
    >
      <ScreensPage
        model={model}
        domainId={domainId}
        {...address}
        onOpen={onOpen}
        onUse={onUse}
        empty={EMPTY[noCode ?? 'none']}
      />
    </CodeProvider>
  )
}
