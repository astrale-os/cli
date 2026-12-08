/**
 * What the Inspector is pointed at: a selection id read against one Domain's bundle. Every
 * lens reads the same target, so a change of lens never re-reads the selection.
 */
import type {
  DefinitionLink,
  HandlerLink,
  IntegrationLink,
  IrCallable,
  IrClass,
  IrTrigger,
  StudioSchemaBundle,
} from '@shared/contracts/schema'
import type { IrClassRef } from '@shared/schema/identity'

import { parseClassRefKey } from '@shared/schema/identity'

import { handlerLinkFor } from '@/lib/callable'
import { viewAnchor } from '@/lib/views'

import { parseGoesId, parsePageId, parseSectionId } from '../lenses/pages'
import { classTarget } from '../lenses/structure'
import { slugOfConstantId } from '../schema/constant-ids'
import { type Constant, constantsOf } from '../schema/constants'
import { definitionOfTarget, foreignCallableOf, isDefinitionTarget } from '../schema/definitions'
import { resolveClass } from '../schema/inheritance'
import { integrationOfTarget, isIntegrationTarget } from '../schema/integrations'
import { parseTriggerTarget } from '../schema/triggers'

export type InspectorTarget =
  | {
      readonly kind: 'class'
      /** the selection id, as the canvas names the Class (`class.X`, `class.<key>`) */
      readonly id: string
      readonly ref: IrClassRef
      /** declared by the Domain on screen */
      readonly local: boolean
      readonly cls: IrClass
    }
  | {
      readonly kind: 'function'
      /** `function.<name>` for a Domain function, `function.<Class>.<method>` for a Method */
      readonly id: string
      /** `Class.method` or the function's name: how handlers and rules key it */
      readonly key: string
      readonly name: string
      /** the Class a Method is declared on; none for a Domain function */
      readonly owner?: string
      /**
       * the Domain that declares it, when another one does: a Method of a Class this Schema
       * names, which a function here calls (`function.<origin>:class.<Class>.<method>`)
       */
      readonly origin?: string
      readonly callable: IrCallable
      readonly static: boolean
      readonly abstract: boolean
      readonly link?: HandlerLink
    }
  | { readonly kind: 'definition'; readonly id: string; readonly definition: DefinitionLink }
  | { readonly kind: 'integration'; readonly id: string; readonly integration: IntegrationLink }
  /** what starts a callable of the Domain with no caller: `trigger.<callable key>:<name>` */
  | {
      readonly kind: 'trigger'
      readonly id: string
      /** the callable it starts: `Class.method` or the function's name */
      readonly key: string
      readonly trigger: IrTrigger
    }
  | { readonly kind: 'view'; readonly id: string; readonly slug: string }
  /** a page of a View: `page.<view>:<path>`; whether the View has it is the page's to say */
  | { readonly kind: 'page'; readonly id: string; readonly slug: string; readonly page: string }
  /** screens of a View whose routes nest together: `section.<view>:<its id>` */
  | {
      readonly kind: 'section'
      readonly id: string
      readonly slug: string
      readonly section: string
    }
  /**
   * a link a screen's code writes: `goes.<from>→<to>`, each end a selection id; or the links of
   * a screen whose target the reading cannot tell, `away.<page>`
   */
  | { readonly kind: 'link'; readonly id: string; readonly from: string; readonly to: string }
  /** a Node the Domain ships with its Schema: `constant.<slug>` */
  | { readonly kind: 'constant'; readonly id: string; readonly constant: Constant }
  /** a selection the bundle names nothing for */
  | { readonly kind: 'missing'; readonly id: string }

/** A target the Schema declares, with a page of its own under each lens. */
export type SchemaTarget = Exclude<
  InspectorTarget,
  { kind: 'missing' | 'view' | 'page' | 'section' | 'link' | 'trigger' | 'constant' }
>

/** What every View's anchor starts with: the anchor of no View. */
const VIEW_ANCHOR = viewAnchor('')

/** The selection id of a Domain function or Method by its handler key (`Class.method`, `fn`). */
export const callableTargetOf = (key: string) => `function.${key}`

/**
 * The comment anchor of a target's own row: a Method is commented under its Class
 * (`class.X.method.m`), every other target under its selection id.
 */
export function anchorOf(target: InspectorTarget): string {
  return target.kind === 'function' && target.owner !== undefined && target.origin === undefined
    ? `class.${target.owner}.method.${target.name}`
    : target.id
}

export function targetOf(bundle: StudioSchemaBundle, id: string): InspectorTarget {
  const ir = bundle.ir
  if (ir === null) return { kind: 'missing', id }
  if (id.startsWith('function.')) {
    const key = id.slice('function.'.length)
    const foreign = foreignCallableOf(key)
    if (foreign) {
      const method = resolveClass(bundle, foreign.ref)?.methods[foreign.method]
      return method === undefined || foreign.ref.origin === ir.domain
        ? { kind: 'missing', id }
        : {
            kind: 'function',
            id,
            key,
            name: foreign.method,
            owner: foreign.ref.name,
            origin: foreign.ref.origin,
            callable: method,
            static: method.static,
            abstract: method.abstract,
          }
    }
    const dot = key.indexOf('.')
    if (dot < 0) {
      const callable = ir.functions[key]
      return callable === undefined
        ? { kind: 'missing', id }
        : {
            kind: 'function',
            id,
            key,
            name: key,
            callable,
            static: true,
            abstract: false,
            ...optional(
              'link',
              handlerLinkFor(bundle.overlay.handlerLinks, ir.domain, key, 'function'),
            ),
          }
    }
    const owner = key.slice(0, dot)
    const name = key.slice(dot + 1)
    const method = ir.classes[owner]?.methods[name]
    return method === undefined
      ? { kind: 'missing', id }
      : {
          kind: 'function',
          id,
          key,
          name,
          owner,
          callable: method,
          static: method.static,
          abstract: method.abstract,
          ...optional('link', handlerLinkFor(bundle.overlay.handlerLinks, owner, name, 'class')),
        }
  }
  if (isDefinitionTarget(id)) {
    const definition = definitionOfTarget(bundle, id)
    return definition === undefined
      ? { kind: 'missing', id }
      : { kind: 'definition', id, definition }
  }
  if (isIntegrationTarget(id)) {
    const integration = integrationOfTarget(bundle, id)
    return integration === undefined
      ? { kind: 'missing', id }
      : { kind: 'integration', id, integration }
  }
  const triggered = parseTriggerTarget(id)
  if (triggered) {
    const dot = triggered.key.indexOf('.')
    const callable =
      dot < 0
        ? ir.functions[triggered.key]
        : ir.classes[triggered.key.slice(0, dot)]?.methods[triggered.key.slice(dot + 1)]
    const trigger = callable?.triggers?.find((each) => each.name === triggered.name)
    return trigger === undefined
      ? { kind: 'missing', id }
      : { kind: 'trigger', id, key: triggered.key, trigger }
  }
  if (slugOfConstantId(id) !== undefined) {
    const constant = constantsOf(bundle).byId.get(id)
    return constant === undefined ? { kind: 'missing', id } : { kind: 'constant', id, constant }
  }
  if (id.startsWith(VIEW_ANCHOR)) return { kind: 'view', id, slug: id.slice(VIEW_ANCHOR.length) }
  const page = parsePageId(id)
  if (page) return { kind: 'page', id, ...page }
  const section = parseSectionId(id)
  if (section) return { kind: 'section', id, ...section }
  const link = parseGoesId(id)
  if (link) return { kind: 'link', id, ...link }
  if (id.startsWith('class.') || id.startsWith('edge.')) {
    const token = id.slice(id.indexOf('.') + 1)
    const imported = parseClassRefKey(token)
    const ref: IrClassRef = imported ?? { origin: ir.domain, kind: 'class', name: token }
    const cls = resolveClass(bundle, ref)
    if (cls === undefined) return { kind: 'missing', id }
    return {
      kind: 'class',
      id: classTarget(ref, ir.domain),
      ref,
      local: ref.origin === ir.domain,
      cls,
    }
  }
  return { kind: 'missing', id }
}

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }
