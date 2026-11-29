/**
 * A View's pages, read statically from its frontend and never executed: each route its router
 * declares, what the code that route renders reaches, and where the links it writes lead.
 *
 * A page is a route declaration the reading recognizes by its syntax, wherever it is written:
 *
 * - `createFileRoute('/path')(…)`, `createLazyFileRoute`, `createRootRoute`: TanStack Router's
 *   route per file;
 * - `createRoute({ path, getParentRoute })`: TanStack Router's routes built in code, each path
 *   joined to its parent's;
 * - `<Route path element>` nested in JSX, and route objects handed to `createBrowserRouter`,
 *   `createHashRouter`, `createMemoryRouter` or `useRoutes`: React Router.
 *
 * A frontend that declares no route is one page. Nothing is inferred from a folder's layout or
 * a file's name: a router the reading does not know reads as one page, never as a guess.
 *
 * What a page reaches is what its declaration reaches, followed one module-scope declaration at
 * a time as the whole View is: a feature imported through an index module counts only for what
 * the page uses of it. A link is a `to` or `href` the page's code writes, or the target of a
 * `navigate`-like call; it counts when it names a page the router declares, and is listed as
 * unresolved when it is computed or names none.
 */
import { Node, SyntaxKind, VariableDeclarationKind, type SourceFile } from 'ts-morph'

import type {
  SourceGap,
  SourceSite,
  ViewPage,
  ViewPageLink,
  ViewPages,
  ViewRouter,
} from '../../../../shared/contracts/schema'
import type { ModuleGraph } from './modules'

import { unwrapExpression } from '../../source-overlay/project'

/** How many pages one View's reading carries. */
export const MAX_PAGES = 400
/** How long a link's words may run. */
const MAX_LABEL = 60

/** What the code reached from some nodes names, and every unit that code runs. */
export interface PageReach {
  facts: Pick<ViewPage, 'calls' | 'definitions' | 'reads'>
  /** the code that runs: each declaration reached, a module's loose statements */
  units: readonly Node[]
}

export interface PageReader {
  /** the entry modules of the frontend, relative to the Domain root: where a View with no route is read from */
  entries: readonly string[]
  /** what the whole frontend reaches: the one page of a View with no route */
  whole: PageReach
  /**
   * What the code reached from `roots` names. The reading stops at `bounds`, the declarations of
   * the other routes: a page that names another route (its parent, a link's target) does not
   * reach what that route renders.
   */
  reach(roots: readonly Node[], bounds: readonly Node[]): PageReach
  site(node: Node): SourceSite
}

type Family = Exclude<ViewRouter, 'none'>

/** A route as its router declares it, before paths are normalized and equal ones merged. */
interface Declared {
  family: Family
  /** a TanStack root route: it frames the routes of either way of declaring them */
  root?: true
  /** its whole path as written, its parents' joined: `/issues/$issueId`, `/_auth/settings/` */
  raw: string
  /** it declares no page of its own: a root, a pathless route */
  layout: boolean
  /** what the route renders and runs: the code followed for it */
  roots: Node[]
  /**
   * What it renders, by the names its code gives: the element it renders and, where that holds
   * one element only, what it holds in turn — a guard round a page, the page.
   */
  names: string[]
  /** the one of `names` that is the page's: settled once the frontend's own components are known */
  name?: string
  /** the route the code nests it in, where it says so */
  parent?: Declared
  /** the declaration its `getParentRoute` names */
  parentUnit?: Node
  /** it declares a path the reading cannot tell: it is no page the reading can name */
  computed?: true
  at: Node
}

const FILE_ROUTES = new Set(['createFileRoute', 'createLazyFileRoute'])
const ROOT_ROUTES = new Set(['createRootRoute', 'createRootRouteWithContext'])
const OBJECT_ROUTERS = new Set([
  'createBrowserRouter',
  'createHashRouter',
  'createMemoryRouter',
  'useRoutes',
])
/** What a React Router route renders, as an attribute or a property. */
const RENDERS = ['element', 'Component', 'lazy', 'errorElement', 'loader', 'action'] as const

const calleeName = (call: Node): string | undefined => {
  if (!Node.isCallExpression(call)) return undefined
  const callee = call.getExpression()
  if (Node.isIdentifier(callee)) return callee.getText()
  return Node.isPropertyAccessExpression(callee) ? callee.getName() : undefined
}

/** How many names the reading follows to the value a constant holds. */
const MAX_NAMES = 4

/**
 * The value a name stands for, where the code writes it once: a `const` and what it is set to, a
 * member of a `const` object (`PATHS.books`), through the module that exports it. The node itself
 * for anything else.
 */
function constantOf(node: Node, depth = 0): Node {
  const value = unwrapExpression(node)
  if (depth >= MAX_NAMES) return value
  if (Node.isIdentifier(value)) {
    const symbol = value.getSymbol()
    const declared = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations()[0]
    if (!declared || !Node.isVariableDeclaration(declared)) return value
    const constant =
      declared.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const
    const set = declared.getInitializer()
    return constant && set ? constantOf(set, depth + 1) : value
  }
  if (Node.isPropertyAccessExpression(value)) {
    const holder = constantOf(value.getExpression(), depth + 1)
    const member = Node.isObjectLiteralExpression(holder)
      ? property(holder, value.getName())
      : undefined
    return member ? constantOf(member, depth + 1) : value
  }
  return value
}

/** A string the code writes whole: a literal, a template of written parts, a constant of one. */
function written(node: Node | undefined): string | undefined {
  if (!node) return undefined
  const value = constantOf(node)
  if (Node.isStringLiteral(value) || Node.isNoSubstitutionTemplateLiteral(value))
    return value.getLiteralValue()
  // a template every part of which is written: `\`${PATHS.account}/*\``
  if (!Node.isTemplateExpression(value)) return undefined
  let whole = value.getHead().getLiteralText()
  for (const span of value.getTemplateSpans()) {
    const part = written(span.getExpression())
    if (part === undefined) return undefined
    whole += part + span.getLiteral().getLiteralText()
  }
  return whole
}

/**
 * A path the code writes, each substitution of a template standing for one parameter:
 * `/issues/${id}` is `/issues/{}`. None for a value the reading cannot tell.
 */
function writtenPath(node: Node | undefined): string | undefined {
  if (!node) return undefined
  const whole = written(node)
  if (whole !== undefined) return whole
  const value = constantOf(node)
  if (!Node.isTemplateExpression(value)) return undefined
  return (
    value.getHead().getLiteralText() +
    value
      .getTemplateSpans()
      .map((span) => `{}${span.getLiteral().getLiteralText()}`)
      .join('')
  )
}

/** The module-scope declaration a node is the value of, else the node itself. */
function unitOf(node: Node): Node {
  let current: Node | undefined = node
  while (current) {
    const parent: Node | undefined = current.getParent()
    if (Node.isVariableDeclaration(current)) {
      const statement = current.getParent()?.getParent()
      if (statement && statement.getParent() && Node.isSourceFile(statement.getParent()!))
        return current
    }
    if (parent && Node.isSourceFile(parent)) break
    current = parent
  }
  return node
}

/** What an object literal sets `name` to: a value, or a method written in place (`lazy() {…}`). */
const property = (object: Node, name: string): Node | undefined => {
  if (!Node.isObjectLiteralExpression(object)) return undefined
  const found = object.getProperty(name)
  if (found && Node.isPropertyAssignment(found)) return found.getInitializer()
  if (found && Node.isShorthandPropertyAssignment(found)) return found.getNameNode()
  if (found && Node.isMethodDeclaration(found)) return found
  return undefined
}

/**
 * What a route renders, by name, outermost first: the component it names (`component: Inbox`),
 * or the element it renders (`element={<Inbox />}`, `component: () => <Inbox />`) and, where an
 * element holds one element only, that one in turn (`<Guard><Inbox /></Guard>`). A module it
 * loads on demand is named by its file (`lazy: () => import('./pages/About')`).
 */
function renderedNames(node: Node | undefined): string[] {
  if (!node) return []
  const value = unwrapExpression(node)
  if (Node.isIdentifier(value)) return /^[A-Z]/.test(value.getText()) ? [value.getText()] : []
  if (Node.isJsxElement(value) || Node.isJsxSelfClosingElement(value)) {
    const tag = tagName(value)
    const held = Node.isJsxElement(value)
      ? value
          .getJsxChildren()
          .filter((child) => Node.isJsxElement(child) || Node.isJsxSelfClosingElement(child))
      : []
    return [
      ...(tag !== undefined && /^[A-Z][A-Za-z0-9]*$/.test(tag) ? [tag] : []),
      ...(held.length === 1 ? renderedNames(held[0]) : []),
    ]
  }
  if (
    Node.isArrowFunction(value) ||
    Node.isFunctionExpression(value) ||
    Node.isMethodDeclaration(value)
  ) {
    const body = value.getBody()
    if (!body) return []
    const loaded = body.getKind() === SyntaxKind.CallExpression ? body : undefined
    const returned = Node.isBlock(body)
      ? body.getDescendantsOfKind(SyntaxKind.ReturnStatement)[0]?.getExpression()
      : body
    const module = loaded && Node.isCallExpression(loaded) ? importedFile(loaded) : undefined
    if (module !== undefined) return [module]
    // a loader that answers what the route renders: `return { Component: Dashboard }`
    const answered = returned ? unwrapExpression(returned) : undefined
    return answered && Node.isObjectLiteralExpression(answered)
      ? renderedNames(property(answered, 'Component') ?? property(answered, 'element'))
      : renderedNames(returned)
  }
  return []
}

/** The file a dynamic `import('./pages/About')` loads, by its name: `About`. */
function importedFile(call: Node): string | undefined {
  if (!Node.isCallExpression(call)) return undefined
  if (call.getExpression().getKind() !== SyntaxKind.ImportKeyword) return undefined
  const file = written(call.getArguments()[0])
    ?.split('/')
    .at(-1)
    ?.replace(/\.[a-z]+$/i, '')
  return file !== undefined && /^[A-Za-z][A-Za-z0-9_-]*$/.test(file) && file !== 'index'
    ? file
    : undefined
}

/** A value with its name, where it has one. */
const named = (name: string | undefined) => (name === undefined ? {} : { name })

/**
 * `parent` then `path`, as a router joins them. `nested` (TanStack Router): a path is always read
 * under its parent, leading slash or not. Otherwise (React Router): a path starting with `/` is
 * whole already.
 */
function join(parent: string, path: string | undefined, nested: boolean): string {
  if (path === undefined || path === '') return parent
  const under = `${parent.replace(/\/$/, '')}/${path.replace(/^\//, '')}`
  return nested || !path.startsWith('/') ? under : path
}

// ── TanStack Router ──────────────────────────────────────────────────────────

function fileRoutes(source: SourceFile): Declared[] {
  const found: Declared[] = []
  for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const name = calleeName(call)
    if (name !== undefined && ROOT_ROUTES.has(name)) {
      // `createRootRouteWithContext<T>()(options)`: the options are the outer call's
      const outer = call.getParent()
      const declared = outer && Node.isCallExpression(outer) ? outer : call
      const options = declared.getArguments()[0]
      found.push({
        family: 'tanstack-file',
        root: true,
        raw: '',
        layout: true,
        roots: [unitOf(declared)],
        names: options ? renderedNames(property(options, 'component')) : [],
        at: declared,
      })
      continue
    }
    // `createFileRoute('/path')(options)`
    const inner = call.getExpression()
    if (!Node.isCallExpression(inner)) continue
    const innerName = calleeName(inner)
    if (innerName === undefined || !FILE_ROUTES.has(innerName)) continue
    const raw = written(inner.getArguments()[0])
    if (raw === undefined) continue
    const last = raw.split('/').filter(Boolean).at(-1)
    const options = call.getArguments()[0]
    found.push({
      family: 'tanstack-file',
      raw,
      // a pathless route frames the routes under it and is no page itself
      layout: last !== undefined && last.startsWith('_'),
      roots: [unitOf(call)],
      names: options ? renderedNames(property(options, 'component')) : [],
      at: call,
    })
  }
  return found
}

function codeRoutes(source: SourceFile, graph: ModuleGraph): Declared[] {
  /** each `createRoute({…})`, by the declaration it is the value of */
  const routes = new Map<Node, { options: Node; call: Node }>()
  for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    if (calleeName(call) !== 'createRoute') continue
    const options = call.getArguments()[0]
    if (!options || !Node.isObjectLiteralExpression(options)) continue
    if (property(options, 'getParentRoute') === undefined) continue
    routes.set(unitOf(call), { options, call })
  }
  if (routes.size === 0) return []

  /** the declaration `getParentRoute: () => parent` names, in this module or an imported one */
  const parentOf = (options: Node): Node | undefined => {
    const getter = property(options, 'getParentRoute')
    const fn = getter ? unwrapExpression(getter) : undefined
    if (!fn || !(Node.isArrowFunction(fn) || Node.isFunctionExpression(fn))) return undefined
    const body = fn.getBody()
    const returned = Node.isBlock(body)
      ? body.getDescendantsOfKind(SyntaxKind.ReturnStatement)[0]?.getExpression()
      : body
    const named = returned ? unwrapExpression(returned) : undefined
    if (!named || !Node.isIdentifier(named)) return undefined
    for (const target of graph.local(source, named.getText()))
      if (target.kind === 'unit') return target.unit
    return undefined
  }
  const paths = new Map<Node, string>()
  const pathOf = (unit: Node, seen: Set<Node>): string => {
    const held = paths.get(unit)
    if (held !== undefined) return held
    const route = routes.get(unit)
    // the root, or a route declared elsewhere: paths start there
    if (!route || seen.has(unit)) return ''
    seen.add(unit)
    const parent = parentOf(route.options)
    const id = written(property(route.options, 'id'))
    const whole = join(
      parent ? pathOf(parent, seen) : '',
      // a route named by `id` alone takes no part of the path
      written(property(route.options, 'path')) ??
        (id === undefined ? undefined : `${PATHLESS}${id}`),
      true,
    )
    paths.set(unit, whole)
    return whole
  }
  return [...routes].map(([unit, { options, call }]): Declared => {
    const parentUnit = parentOf(options)
    return {
      family: 'tanstack-code' as const,
      ...(parentUnit ? { parentUnit } : {}),
      raw: pathOf(unit, new Set()),
      // an `id` alone frames the routes under it
      layout: property(options, 'path') === undefined,
      ...(property(options, 'path') !== undefined &&
      written(property(options, 'path')) === undefined
        ? { computed: true as const }
        : {}),
      roots: [unit],
      names: renderedNames(property(options, 'component')),
      at: call,
    }
  })
}

// ── React Router ─────────────────────────────────────────────────────────────

const tagName = (element: Node): string | undefined => {
  const opening = Node.isJsxElement(element) ? element.getOpeningElement() : element
  return Node.isJsxSelfClosingElement(opening) || Node.isJsxOpeningElement(opening)
    ? opening.getTagNameNode().getText()
    : undefined
}

const attribute = (element: Node, name: string): Node | true | undefined => {
  const opening = Node.isJsxElement(element) ? element.getOpeningElement() : element
  if (!(Node.isJsxSelfClosingElement(opening) || Node.isJsxOpeningElement(opening)))
    return undefined
  for (const each of opening.getAttributes()) {
    if (!Node.isJsxAttribute(each) || each.getNameNode().getText() !== name) continue
    const initializer = each.getInitializer()
    if (!initializer) return true
    return Node.isJsxExpression(initializer) ? (initializer.getExpression() ?? true) : initializer
  }
  return undefined
}

/** Whether a route is the index of the one it is nested in. */
const isIndexElement = (element: Node) => attribute(element, 'index') !== undefined
const isIndexObject = (object: Node) => property(object, 'index')?.getText() === 'true'

function elementRoutes(source: SourceFile): Declared[] {
  const found: Declared[] = []
  const visit = (element: Node, parent: Declared | undefined) => {
    const path = attribute(element, 'path')
    const index = isIndexElement(element)
    const own = path === true || path === undefined ? undefined : written(path)
    const children = Node.isJsxElement(element)
      ? element.getJsxChildren().filter((child) => tagName(child) === 'Route')
      : []
    // a route with no path of its own takes no part of it: what it frames is declared under it
    const raw = join(
      parent?.raw.replace(/\/$/, '') ?? '',
      own ?? (index ? undefined : `${PATHLESS}${found.length}`),
      false,
    )
    const rendered = (['element', 'Component', 'lazy'] as const).map((name) =>
      attribute(element, name),
    )
    const declared: Declared = {
      family: 'react-router',
      raw: index ? `${raw}/` : raw,
      // a route frames the routes nested in it when it has no path of its own, or when one of
      // them is its index: that one is then the page at its path
      layout: !index && (own === undefined || children.some(isIndexElement)),
      ...(path !== undefined && path !== true && own === undefined
        ? { computed: true as const }
        : {}),
      roots: RENDERS.flatMap((name) => {
        const value = attribute(element, name)
        return value === undefined || value === true ? [] : [value]
      }),
      names: rendered.flatMap((value) =>
        value === undefined || value === true ? [] : renderedNames(value),
      ),
      ...(parent ? { parent } : {}),
      at: element,
    }
    found.push(declared)
    for (const child of children) visit(child, declared)
  }
  for (const element of [
    ...source.getDescendantsOfKind(SyntaxKind.JsxElement),
    ...source.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
  ]) {
    if (tagName(element) !== 'Route') continue
    // a nested `<Route>` is visited from the one it is nested in
    const outer = element.getFirstAncestorByKind(SyntaxKind.JsxElement)
    if (outer && tagName(outer) === 'Route') continue
    visit(element, undefined)
  }
  return found
}

/** The array a router is handed: written in place, or the one a variable is set to. */
function routeList(node: Node | undefined): Node[] {
  if (!node) return []
  let value = unwrapExpression(node)
  if (Node.isIdentifier(value)) {
    const declared = value.getSymbol()?.getDeclarations()[0]
    const set =
      declared && Node.isVariableDeclaration(declared) ? declared.getInitializer() : undefined
    if (!set) return []
    value = unwrapExpression(set)
  }
  return Node.isArrayLiteralExpression(value)
    ? value.getElements().map((each) => unwrapExpression(each))
    : []
}

function objectRoutes(source: SourceFile): Declared[] {
  const found: Declared[] = []
  const visit = (object: Node, parent: Declared | undefined) => {
    if (!Node.isObjectLiteralExpression(object)) return
    const path = written(property(object, 'path'))
    const index = isIndexObject(object)
    const children = routeList(property(object, 'children'))
    const raw = join(
      parent?.raw.replace(/\/$/, '') ?? '',
      path ?? (index ? undefined : `${PATHLESS}${found.length}`),
      false,
    )
    const declared: Declared = {
      family: 'react-router',
      raw: index ? `${raw}/` : raw,
      layout: !index && (property(object, 'path') === undefined || children.some(isIndexObject)),
      ...(property(object, 'path') !== undefined && path === undefined
        ? { computed: true as const }
        : {}),
      roots: RENDERS.flatMap((name) => property(object, name) ?? []),
      names: (['element', 'Component', 'lazy'] as const).flatMap((name) =>
        renderedNames(property(object, name)),
      ),
      ...(parent ? { parent } : {}),
      at: object,
    }
    found.push(declared)
    for (const child of children) visit(child, declared)
  }
  for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const name = calleeName(call)
    if (name === undefined || !OBJECT_ROUTERS.has(name)) continue
    for (const each of routeList(call.getArguments()[0])) visit(each, undefined)
  }
  return found
}

// ── paths ────────────────────────────────────────────────────────────────────

const isParameter = (segment: string) =>
  segment.startsWith('$') || segment.startsWith(':') || segment === '*' || segment === '{}'

/**
 * What stands in a path as written for a route that takes no part of it: a layout declared with
 * no path. No path a router serves holds it.
 */
const PATHLESS = '%pathless:'

/**
 * A path as a reader names its page: no segment of a route that takes no part of it, no trailing
 * slash; `/` for none left. `conventions`: the path is written as TanStack Router's files name
 * routes, where `_auth` and `(app)` take no part of the path and `posts_` is `posts`.
 */
export function pagePath(raw: string, conventions = false): string {
  const segments = raw
    .split(/[?#]/)[0]!
    .split('/')
    .filter((segment) => segment !== '' && !segment.startsWith(PATHLESS))
    .filter((segment) => !conventions || !(segment.startsWith('_') || /^\(.*\)$/.test(segment)))
    .map((segment) => (conventions ? segment.replace(/_$/, '') : segment))
  return `/${segments.join('/')}`
}

/** What two spellings of one page share: its static segments, a parameter standing as `{}`. */
const pageKey = (path: string) =>
  pagePath(path)
    .split('/')
    .map((segment) => (isParameter(segment) ? '{}' : segment))
    .join('/')

const parametersOf = (path: string) =>
  path
    .split('/')
    .filter(isParameter)
    .map((segment) => segment.replace(/^[$:]/, '') || '*')

/** `to`, written on the page at `from`, as a whole path: `.` and `..` are read from there. */
function resolved(to: string, from: string): string | undefined {
  const bare = to.split(/[?#]/)[0]!
  if (bare === '') return undefined
  if (bare.startsWith('/')) return bare
  if (/^[a-z][a-z0-9+.-]*:/i.test(bare)) return undefined
  const segments = from.split('/').filter(Boolean)
  for (const segment of bare.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') segments.pop()
    else segments.push(segment)
  }
  return `/${segments.join('/')}`
}

// ── links ────────────────────────────────────────────────────────────────────

/** A call that takes the reader to another page, whatever it is handed: `navigate`, `redirect`… */
const NAVIGATES = /^(navigate|redirect|linkOptions|buildLocation)$/
/**
 * A call that may: `router.push`, `history.replace`. An array's `push` is called the same, so it
 * counts only when it is handed a path the code writes.
 */
const MAY_NAVIGATE = /^(push|replace)$/

/**
 * The paths a value may be, where the code writes each: one for a path written whole, each side
 * of a choice (`a ? '/x' : '/y'`, `'/x' || '/y'`). None for a value the reading cannot tell.
 */
function writtenPaths(node: Node | undefined): string[] | undefined {
  if (!node) return undefined
  const value = unwrapExpression(node)
  if (Node.isConditionalExpression(value)) {
    const [yes, no] = [writtenPaths(value.getWhenTrue()), writtenPaths(value.getWhenFalse())]
    return yes && no ? [...yes, ...no] : undefined
  }
  if (Node.isBinaryExpression(value)) {
    const operator = value.getOperatorToken().getKind()
    if (operator === SyntaxKind.BarBarToken || operator === SyntaxKind.QuestionQuestionToken) {
      const [left, right] = [writtenPaths(value.getLeft()), writtenPaths(value.getRight())]
      return left && right ? [...left, ...right] : undefined
    }
  }
  const one = writtenPath(value)
  return one === undefined ? undefined : [one]
}

/**
 * The words an element shows, where the code writes them all: its own text and that of what it
 * nests. An element part of whose text is computed (`#{invoice.id}`) is told by how it is named
 * (`aria-label`, `title`), else not at all: half a sentence is no label.
 */
function wordsOf(element: Node): string | undefined {
  const named = (name: string) => {
    const value = attribute(element, name)
    return value === undefined || value === true ? undefined : written(value)
  }
  const texts: string[] = []
  let computed = false
  if (Node.isJsxElement(element)) {
    for (const child of element.getJsxChildren()) {
      if (Node.isJsxText(child)) texts.push(child.getText())
      else if (Node.isJsxExpression(child)) {
        const said = child.getExpression()
        const text = said ? written(said) : ''
        if (text === undefined) computed = true
        else texts.push(text)
      } else if (Node.isJsxElement(child)) {
        // what a nested element shows is part of the words: an icon beside them adds none
        const inner = wordsOf(child)
        if (inner !== undefined) texts.push(inner)
      }
    }
  }
  const shown = computed ? '' : texts.join(' ').replace(/\s+/g, ' ').trim()
  const words = shown || named('aria-label') || named('title') || ''
  if (words === '') return undefined
  return words.length > MAX_LABEL ? `${words.slice(0, MAX_LABEL - 1)}…` : words
}

interface Written {
  /** the target as written, `{}` standing for a computed part; none when it cannot be told */
  to: string | undefined
  label?: string
  /** written as a router's link (`to`), which names a page; an `href` may name anything */
  router: boolean
  at: Node
}

const looksLikePath = (path: string) => /^[./]/.test(path)

/** Every link a unit's code writes. */
function linksIn(unit: Node): Written[] {
  const found: Written[] = []
  const add = (at: Node, value: Node | undefined, router: boolean, label?: string) => {
    const paths = writtenPaths(value) ?? [undefined]
    for (const to of paths)
      found.push({ to, ...(label === undefined ? {} : { label }), router, at })
  }
  const visit = (node: Node) => {
    if (Node.isJsxAttribute(node)) {
      const name = node.getNameNode().getText()
      if (name !== 'to' && name !== 'href') return
      const initializer = node.getInitializer()
      const value =
        initializer && Node.isJsxExpression(initializer) ? initializer.getExpression() : initializer
      // a computed `href` may leave the application: only a written one is a link
      if (name === 'href' && writtenPaths(value) === undefined) return
      const element = node.getParent()?.getParent()
      const owner = element && Node.isJsxOpeningElement(element) ? element.getParent() : element
      add(node, value, name === 'to', owner ? wordsOf(owner) : undefined)
      return
    }
    if (Node.isCallExpression(node)) {
      const name = calleeName(node)
      if (name === undefined) return
      const sure = NAVIGATES.test(name)
      if (!sure && !MAY_NAVIGATE.test(name)) return
      const first = node.getArguments()[0]
      const value = first ? unwrapExpression(first) : undefined
      if (!value) return
      const target = Node.isObjectLiteralExpression(value)
        ? (property(value, 'to') ?? property(value, 'pathname'))
        : value
      if (!target) return
      // `navigate(-1)` goes back: it names no page
      if (Node.isNumericLiteral(target) || Node.isPrefixUnaryExpression(target)) return
      const paths = writtenPaths(target)
      // a call that surely navigates is a link whatever it is handed; any other only where it
      // is handed a path the code writes
      if (sure || (paths !== undefined && paths.every(looksLikePath))) add(node, target, true)
      return
    }
    // a link written as data: `{ to: '/issues', label: 'Issues' }`
    if (Node.isPropertyAssignment(node) && node.getName() === 'to') {
      const object = node.getParent()
      const call = object?.getParent()
      const callee = call && Node.isCallExpression(call) ? (calleeName(call) ?? '') : ''
      if (NAVIGATES.test(callee) || MAY_NAVIGATE.test(callee)) return
      const paths = writtenPaths(node.getInitializer())
      if (paths === undefined || !paths.every(looksLikePath)) return
      const label =
        object &&
        (written(property(object, 'label')) ??
          written(property(object, 'title')) ??
          written(property(object, 'name')))
      add(node, node.getInitializer(), true, label || undefined)
    }
  }
  visit(unit)
  unit.forEachDescendant(visit)
  return found
}

// ── the reading ──────────────────────────────────────────────────────────────

function familyOf(declared: readonly Declared[]): Family | undefined {
  const counts = new Map<Family, number>()
  for (const each of declared)
    if (!each.root) counts.set(each.family, (counts.get(each.family) ?? 0) + 1)
  // one frontend has one router: the family that declares the most routes is it
  const most = [...counts].sort((left, right) => right[1] - left[1])[0]?.[0]
  return most ?? (declared.length > 0 ? declared[0]!.family : undefined)
}

interface Merged {
  path: string
  /** every route that declares it */
  declared: Declared[]
  layout: boolean
  roots: Node[]
  name?: string
  at: Node
}

/** The View read as one page: what a frontend with no route is, and what a failed reading falls back to. */
function onePage(reader: PageReader, gaps: SourceGap[] = []): ViewPages {
  return {
    router: 'none',
    gaps,
    pages: [
      {
        id: '/',
        path: '/',
        params: [],
        file: reader.entries[0] ?? '',
        line: 1,
        ...reader.whole.facts,
        links: [],
        unresolved: [],
      },
    ],
  }
}

/**
 * A View's pages. It never throws: where the reading fails, the View is one page, and the failure
 * is said among what it could not read.
 */
export function readViewPages(graph: ModuleGraph, reader: PageReader): ViewPages {
  try {
    return readPages(graph, reader)
  } catch (error) {
    return onePage(reader, [
      {
        file: reader.entries[0] ?? '',
        line: 1,
        reason: `its pages could not be read: ${error instanceof Error ? error.message : String(error)}`,
      },
    ])
  }
}

function readPages(graph: ModuleGraph, reader: PageReader): ViewPages {
  const declared: Declared[] = []
  for (const source of graph.modules.values()) {
    declared.push(...fileRoutes(source), ...codeRoutes(source, graph))
    declared.push(...elementRoutes(source), ...objectRoutes(source))
  }
  // A route is called by a component the frontend's own code declares, never by a router's:
  // the innermost one it renders alone, else the file it loads on demand.
  for (const each of declared) {
    const source = each.at.getSourceFile()
    const authored = each.names.filter((name) =>
      graph.local(source, name).some((target) => target.kind === 'unit'),
    )
    const name = authored.at(-1) ?? each.names.find((name) => !graph.local(source, name).length)
    if (name !== undefined) each.name = name
  }
  const family = familyOf(declared)
  if (family === undefined) return onePage(reader)

  const mine = declared.filter(
    (each) => each.family === family || (each.root && family !== 'react-router'),
  )
  nest(mine, family)
  if (family === 'react-router') mountDescendants(mine, reader)

  // One page per path: a lazy half, an index route and the route it is the index of are one.
  const merged = new Map<string, Merged>()
  const gaps: SourceGap[] = []
  for (const each of mine) {
    // a route that frames others and renders nothing itself is no card: only its place in a path
    if (each.layout && each.roots.length === 0) continue
    if (each.computed) {
      gaps.push({
        ...reader.site(each.at),
        reason: 'declares a route whose path the code computes: it is no page read',
      })
      continue
    }
    const path =
      each.layout && each.raw === '' ? '' : pagePath(each.raw, family === 'tanstack-file')
    // a layout stays apart from the page of the same path: what it reaches is every page's
    const key = each.layout ? `layout:${each.raw}` : pageKey(path)
    const held = merged.get(key)
    if (held) {
      held.declared.push(each)
      held.roots.push(...each.roots)
      // an index route names the page; the route it is the index of names its frame
      if (each.name !== undefined && (held.name === undefined || each.raw.endsWith('/')))
        held.name = each.name
    } else {
      merged.set(key, {
        path,
        declared: [each],
        layout: each.layout,
        roots: [...each.roots],
        ...named(each.name),
        at: each.at,
      })
    }
    if (merged.size >= MAX_PAGES) break
  }
  const byKey = new Map(
    [...merged.values()]
      .filter((page) => !page.layout)
      .map((page) => [pageKey(page.path), page.path]),
  )

  const routes = declared.map((each) => unitOf(each.at))
  /** The pages a layout frames: those a route of it is an ancestor of. */
  const framedBy = (layout: Merged) =>
    [...merged.values()]
      .filter(
        (page) =>
          !page.layout &&
          page.declared.some((route) =>
            ancestorsOf(route).some((ancestor) => layout.declared.includes(ancestor)),
          ),
      )
      .map((page) => page.path)
      .sort()
  const pages = [...merged.values()].map((page): ViewPage => {
    const reach = reader.reach(
      page.roots,
      routes.filter((route) => !page.roots.includes(route)),
    )
    const site = reader.site(page.at)
    const links = linksFor(page.path, page.layout, reach.units, byKey, reader)
    return {
      // a layout is named by where it is declared, a path no page has
      id: page.layout ? `layout:${page.declared[0]!.raw.replaceAll(PATHLESS, '_')}` : page.path,
      path: page.path,
      ...named(page.name),
      params: parametersOf(page.path),
      ...site,
      ...(page.layout ? { layout: true as const, frames: framedBy(page) } : {}),
      ...reach.facts,
      links: links.links,
      unresolved: links.unresolved,
    }
  })
  return {
    router: family,
    gaps,
    pages: pages.sort(
      (left, right) =>
        Number(right.layout === true) - Number(left.layout === true) ||
        left.path.localeCompare(right.path),
    ),
  }
}

/** The routes a route is nested in, the nearest first. */
function ancestorsOf(route: Declared): Declared[] {
  const found: Declared[] = []
  for (let each = route.parent; each && !found.includes(each); each = each.parent) found.push(each)
  return found
}

/**
 * Nests each route in the one that frames it, where the code does not already say: a route built
 * in code in the one its `getParentRoute` names; a route per file in the one whose path its own
 * continues, else in the root.
 */
function nest(routes: readonly Declared[], family: Family): void {
  const root = routes.find((each) => each.root)
  const byUnit = new Map(routes.map((each) => [each.roots[0], each]))
  const segments = (raw: string) => raw.split('/').filter(Boolean)
  for (const each of routes) {
    if (each.parent || each === root) continue
    if (each.parentUnit) {
      const parent = byUnit.get(each.parentUnit)
      if (parent && parent !== each) each.parent = parent
      continue
    }
    if (family !== 'tanstack-file') continue
    const own = segments(each.raw)
    const over = routes
      .filter((other) => other !== each && other !== root && !other.root)
      .filter((other) => {
        const theirs = segments(other.raw)
        return (
          theirs.length < own.length && theirs.every((segment, index) => segment === own[index])
        )
      })
      .sort((left, right) => segments(right.raw).length - segments(left.raw).length)[0]
    const parent = over ?? root
    if (parent) each.parent = parent
  }
}

/**
 * React Router's descendant routes: a `<Routes>` written in a component that a page ending in
 * `/*` renders is served under that page's path. Each such route, and what is nested in it, is
 * moved there.
 */
function mountDescendants(routes: readonly Declared[], reader: PageReader): void {
  const within = (outer: Node, inner: Node) =>
    outer.getSourceFile() === inner.getSourceFile() &&
    outer.getPos() <= inner.getPos() &&
    inner.getEnd() <= outer.getEnd()
  const tops = routes.filter((each) => !each.parent)
  for (const mount of routes.filter((each) => /\/\*$/.test(each.raw) && each.roots.length > 0)) {
    const rendered = reader.reach(mount.roots, []).units
    const base = mount.raw.replace(/\/\*$/, '')
    for (const top of tops) {
      if (top === mount || top.parent || ancestorsOf(mount).includes(top)) continue
      if (!rendered.some((unit) => within(unit, top.at))) continue
      for (const each of routes)
        if (each === top || ancestorsOf(each).includes(top)) each.raw = `${base}${each.raw}`
      top.parent = mount
    }
  }
}

/**
 * The page a path with values in it names (`/books/42` is `/books/:bookId`): the one whose every
 * segment is the same or a parameter, the most of them the same; else the one whose `*` takes
 * the rest of it.
 */
function matching(path: string, pages: ReadonlyMap<string, string>): string | undefined {
  const asked = pagePath(path).split('/').filter(Boolean)
  let best: { page: string; same: number } | undefined
  for (const [key, page] of pages) {
    const segments = key.split('/').filter(Boolean)
    const splat = page.split('/').at(-1) === '*'
    const fixed = splat ? segments.slice(0, -1) : segments
    if (splat ? asked.length < fixed.length : asked.length !== fixed.length) continue
    if (!fixed.every((segment, index) => segment === '{}' || segment === asked[index])) continue
    // a page that names more of the path wins; a `*` page only where no other does
    const same = fixed.filter((segment) => segment !== '{}').length * 2 + (splat ? 0 : 1)
    if (!best || same > best.same) best = { page, same }
  }
  return best?.page
}

/** The links the code of the page at `from` writes, each led to the page it names. */
function linksFor(
  from: string,
  /** written on a layout, which is no page: a link to the page at its own path is one */
  layout: boolean,
  units: readonly Node[],
  pages: ReadonlyMap<string, string>,
  reader: PageReader,
): { links: ViewPageLink[]; unresolved: SourceGap[] } {
  const links = new Map<string, { label?: string; sites: SourceSite[] }>()
  const unresolved = new Map<string, SourceGap>()
  const cannotTell = (at: Node, reason: string) => {
    const site = reader.site(at)
    unresolved.set(`${site.file}:${site.line}:${reason}`, { ...site, reason })
  }
  for (const unit of units) {
    for (const link of linksIn(unit)) {
      if (link.to === undefined) {
        cannotTell(link.at, 'links to a page the code computes')
        continue
      }
      const whole = resolved(link.to, from)
      // another site, an anchor of the same page: no page of this View
      if (whole === undefined) continue
      const to = pages.get(pageKey(whole)) ?? matching(whole, pages)
      if (to === undefined) {
        // an `href` that names no page leads out of the View: another site, a server's route
        if (link.router) cannotTell(link.at, `links to \`${link.to}\`, which names no page read`)
        continue
      }
      if (to === from && !layout) continue
      const held = links.get(to) ?? { sites: [] }
      held.sites.push(reader.site(link.at))
      if (held.label === undefined && link.label !== undefined) held.label = link.label
      links.set(to, held)
    }
  }
  const bySite = (left: SourceSite, right: SourceSite) =>
    left.file.localeCompare(right.file) || left.line - right.line
  return {
    links: [...links]
      .map(([to, { label, sites }]) => ({
        to,
        ...(label === undefined ? {} : { label }),
        sites: [...new Map(sites.map((site) => [`${site.file}:${site.line}`, site])).values()].sort(
          bySite,
        ),
      }))
      .sort((left, right) => left.to.localeCompare(right.to)),
    unresolved: [...unresolved.values()].sort(
      (left, right) => bySite(left, right) || left.reason.localeCompare(right.reason),
    ),
  }
}
