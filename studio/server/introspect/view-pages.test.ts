import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type {
  DefinitionLink,
  IrClass,
  IrMethod,
  SchemaIR,
  ViewPage,
  ViewPages,
} from '../../shared/contracts/schema'

import { buildViews } from './anatomy/views'
import { pagePath } from './anatomy/views/pages'

/**
 * A View's pages are read from whichever router its frontend uses. Each frontend below is a
 * different application written a different way — a route per file, routes built in code, routes
 * nested in JSX, route objects, no route at all — over one small library Domain.
 */

const method = (name: string): IrMethod => ({
  name,
  input: {},
  output: { mode: 'value', schema: {} },
  static: false,
  abstract: false,
  executable: true,
  auth: 'authorized',
})

const libraryClass = (name: string, methods: string[] = []): IrClass => ({
  type: 'node',
  name,
  origin: 'library.example',
  ref: { origin: 'library.example', kind: 'class', name },
  properties: {},
  methods: Object.fromEntries(methods.map((each) => [each, method(each)])),
})

const library: SchemaIR = {
  version: 'v1',
  format: 'astrale.dsl',
  domain: 'library.example',
  importsByKey: {},
  importedClassesByKey: {},
  classes: {
    Book: libraryClass('Book', ['lend', 'retire']),
    Loan: libraryClass('Loan', ['close']),
    Reader: libraryClass('Reader'),
  },
  functions: {
    exportCatalogue: {
      name: 'exportCatalogue',
      input: {},
      output: { mode: 'value', schema: {} },
      auth: 'authorized',
    },
  },
  views: {},
  policies: {},
  dependencies: [],
  core: { nodes: {}, edges: [] },
}

const query = (id: string, name: string, cls: string): DefinitionLink => ({
  kind: 'query',
  id,
  name,
  file: `queries/${name}.ts`,
  line: 3,
  classes: [cls],
  effects: [{ kind: 'read', class: cls, verb: 'where', file: `queries/${name}.ts`, line: 4 }],
})

const reach = {
  ir: library,
  definitions: [
    query('library.book.all', 'allBooks', 'Book'),
    query('library.loan.overdue', 'overdueLoans', 'Loan'),
  ],
  dependencies: {},
}

const QUERIES = {
  'queries/allBooks.ts': `import { defineQuery } from '@astrale-os/sdk/query'

export const allBooks = defineQuery()('library.book.all', {
  build: (_, d) => d.Book.all(),
})
`,
  'queries/overdueLoans.ts': `import { defineQuery } from '@astrale-os/sdk/query'

export const overdueLoans = defineQuery()('library.loan.overdue', {
  build: (_, d) => d.Loan.where((loan) => loan.overdue.is(true)).all(),
})
`,
}

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

/** The pages of the one View of a Domain whose frontend is `files`, entered at `src/main.tsx`. */
function pagesOf(files: Record<string, string>): ViewPages {
  const root = mkdtempSync(join(tmpdir(), 'studio-view-pages-'))
  roots.push(root)
  const all: Record<string, string> = {
    'astrale.config.ts': `import { defineProject } from '@astrale-os/sdk/project'
import { domain } from './domain.js'
export default defineProject({ domain })
`,
    'package.json': JSON.stringify({ name: '@example/library' }),
    'schema/index.ts': `export const schema = defineSchema('library.example', { name: 'Library', views: { desk: view({}) } })\n`,
    'domain.ts': `import { defineFrontend, vite } from '@astrale-os/sdk/domain'
export const frontend = defineFrontend({ schema, source: vite(), routes: { desk: { path: '/desk', document: 'index.html' } } })
`,
    'index.html': `<!doctype html><div id="root"></div><script type="module" src="/src/main.tsx"></script>\n`,
    ...QUERIES,
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const [view] = buildViews(root, 'schema', { desk: { name: 'desk' } }, undefined, reach)
  if (view?.reach?.status !== 'read')
    throw new Error(`the View was not read: ${JSON.stringify(view?.reach)}`)
  return view.reach.pages
}

const page = (pages: ViewPages, id: string): ViewPage => {
  const found = pages.pages.find((each) => each.id === id)
  if (!found)
    throw new Error(`no page ${id} among ${pages.pages.map((each) => each.id).join(', ')}`)
  return found
}
const calls = (of: ViewPage) => of.calls.map((call) => call.key)
const uses = (of: ViewPage) => of.definitions.map((use) => use.id)
const reads = (of: ViewPage) => of.reads.map((read) => read.class)
const links = (of: ViewPage) =>
  of.links.map((link) => (link.label === undefined ? link.to : `${link.to} “${link.label}”`))

/** The feature modules every frontend below renders, imported through one index module. */
const FEATURES = {
  'src/features/index.ts': `export { Catalogue } from './catalogue'
export { BookPage } from './book'
export { Settings } from './settings'
`,
  'src/features/catalogue.tsx': `import { useQuery } from '@astrale-os/shell-react'
import { allBooks } from '../../queries/allBooks'
import { Link } from './link'

export function Catalogue() {
  const books = useQuery(allBooks, undefined)
  return <Link to="/books/$bookId" params={{ bookId: '1' }}>Open the book</Link>
}
`,
  'src/features/book.tsx': `import { useAction, useDomain } from '@astrale-os/shell-react'
import { schema } from '../../schema/index.js'
import { Link, useNavigate } from './link'

export function BookPage({ next }: { next: string }) {
  const { Book } = useDomain(schema).domain.classes
  const lend = useAction(Book.methods.lend)
  const retire = useAction(Book.methods.retire)
  const navigate = useNavigate()
  const leave = () => navigate({ to: '/books' })
  return (
    <div>
      <a href="https://example.org/help">Help</a>
      <Link to={next}>Next</Link>
      <Link to="/nowhere">Lost</Link>
      <button aria-label="Back to the catalogue" onClick={leave} />
    </div>
  )
}
`,
  'src/features/settings.tsx': `import { useAction, useDomain } from '@astrale-os/shell-react'
import { schema } from '../../schema/index.js'
import { Link } from './link'

export function Settings() {
  const exportAll = useAction(useDomain(schema).domain.functions.exportCatalogue)
  return <Link to="..">Back</Link>
}
`,
  'src/features/link.tsx': `export function Link(props: any) { return null }
export function useNavigate() { return (to: any) => {} }
`,
}

describe('a route per file (TanStack Router)', () => {
  const pages = pagesOf({
    ...FEATURES,
    'src/main.tsx': `import { createRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
export const router = createRouter({ routeTree })
`,
    'src/routeTree.gen.ts': `import { Route as rootRoute } from './routes/__root'
import { Route as IndexRoute } from './routes/index'
import { Route as BooksRoute } from './routes/books/index'
import { Route as BookRoute } from './routes/books/$bookId'
import { Route as StaffRoute } from './routes/_staff'
import { Route as SettingsRoute } from './routes/_staff/settings'
export const routeTree = rootRoute.addChildren([IndexRoute, BooksRoute, BookRoute, StaffRoute.addChildren([SettingsRoute])])
`,
    'src/routes/__root.tsx': `import { createRootRoute, Link, Outlet } from '@tanstack/react-router'

export const Route = createRootRoute({ component: Frame })

function Frame() {
  return (
    <nav>
      <Link to="/">Home</Link>
      <Link to="/books">Catalogue</Link>
      <Outlet />
    </nav>
  )
}
`,
    'src/routes/index.tsx': `import { useQuery } from '@astrale-os/shell-react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { overdueLoans } from '../../queries/overdueLoans'

export const Route = createFileRoute('/')({ component: Home })

function Home() {
  const overdue = useQuery(overdueLoans, undefined)
  return <Link to="/books">Browse the catalogue</Link>
}
`,
    'src/routes/books/index.tsx': `import { createFileRoute } from '@tanstack/react-router'
import { Catalogue } from '../../features'

export const Route = createFileRoute('/books/')({ component: Catalogue })
`,
    'src/routes/books/$bookId.tsx': `import { createFileRoute } from '@tanstack/react-router'
import { BookPage } from '../../features'

export const Route = createFileRoute('/books/$bookId')({
  component: () => <BookPage next="/" />,
})
`,
    'src/routes/_staff.tsx': `import { createFileRoute, Link, Outlet } from '@tanstack/react-router'

export const Route = createFileRoute('/_staff')({ component: Gate })

function Gate() {
  return (
    <div>
      <Link to="/">Leave</Link>
      <Outlet />
    </div>
  )
}
`,
    'src/routes/_staff/settings.tsx': `import { createFileRoute } from '@tanstack/react-router'
import { Settings } from '../../features'

export const Route = createFileRoute('/_staff/settings')({ component: Settings })
`,
  })

  test('every route is a page by its path; a root and a pathless route are layouts', () => {
    expect(pages.router).toBe('tanstack-file')
    expect(pages.pages.map((each) => [each.id, each.path, each.name])).toEqual([
      ['layout:', '', 'Frame'],
      ['layout:/_staff', '/', 'Gate'],
      ['/', '/', 'Home'],
      ['/books', '/books', 'Catalogue'],
      ['/books/$bookId', '/books/$bookId', 'BookPage'],
      // a pathless segment takes no part of the path
      ['/settings', '/settings', 'Settings'],
    ])
    expect(page(pages, '/books/$bookId').params).toEqual(['bookId'])
    expect(page(pages, '/')).toMatchObject({ file: 'src/routes/index.tsx', line: 5 })
  })

  test('a layout says which pages it frames', () => {
    expect(page(pages, 'layout:').frames).toEqual(['/', '/books', '/books/$bookId', '/settings'])
    expect(page(pages, 'layout:/_staff').frames).toEqual(['/settings'])
  })

  test('a page reaches what its own route renders, and nothing of a feature beside it', () => {
    expect(uses(page(pages, '/'))).toEqual(['library.loan.overdue'])
    expect(reads(page(pages, '/'))).toEqual(['Loan'])
    // the catalogue and the book page come through one index module: each page keeps its own
    expect(uses(page(pages, '/books'))).toEqual(['library.book.all'])
    expect(calls(page(pages, '/books'))).toEqual([])
    expect(calls(page(pages, '/books/$bookId'))).toEqual(['Book.lend', 'Book.retire'])
    expect(uses(page(pages, '/books/$bookId'))).toEqual([])
    expect(calls(page(pages, '/settings'))).toEqual(['exportCatalogue'])
    // a layout reaches what it renders itself, never what its pages do
    expect(calls(page(pages, 'layout:'))).toEqual([])
    expect(uses(page(pages, 'layout:'))).toEqual([])
  })

  test('a link leads to the page it names, with the words on it', () => {
    expect(links(page(pages, 'layout:'))).toEqual(['/ “Home”', '/books “Catalogue”'])
    expect(links(page(pages, '/'))).toEqual(['/books “Browse the catalogue”'])
    expect(links(page(pages, '/books'))).toEqual(['/books/$bookId “Open the book”'])
    // a `navigate` call is a link too; the route's own element links home; `..` is read from here
    expect(links(page(pages, '/books/$bookId'))).toEqual(['/books'])
    expect(links(page(pages, '/settings'))).toEqual(['/ “Back”'])
    // a layout is no page: its link to the page at its own path is one
    expect(links(page(pages, 'layout:/_staff'))).toEqual(['/ “Leave”'])
  })

  test('a link the code computes, or that names no page, is said; another site is no link', () => {
    expect(page(pages, '/books/$bookId').unresolved).toEqual([
      { file: 'src/features/book.tsx', line: 14, reason: 'links to a page the code computes' },
      {
        file: 'src/features/book.tsx',
        line: 15,
        reason: 'links to `/nowhere`, which names no page read',
      },
    ])
    expect(page(pages, '/books').unresolved).toEqual([])
  })
})

describe('routes built in code (TanStack Router)', () => {
  const pages = pagesOf({
    ...FEATURES,
    'src/main.tsx': `import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router'
import { BookPage, Catalogue, Settings } from './features'

const rootRoute = createRootRoute({ component: () => <Outlet /> })
const shelvesRoute = createRoute({ getParentRoute: () => rootRoute, id: 'shelves', component: Shelves })
const catalogueRoute = createRoute({ getParentRoute: () => shelvesRoute, path: '/', component: Catalogue })
const bookRoute = createRoute({
  getParentRoute: () => shelvesRoute,
  path: '/books/$bookId',
  component: () => <BookPage next="/" />,
})
const accountRoute = createRoute({ getParentRoute: () => rootRoute, path: '/account' })
const settingsRoute = createRoute({ getParentRoute: () => accountRoute, path: '/settings', component: Settings })

function Shelves() {
  return <Outlet />
}

export const router = createRouter({
  routeTree: rootRoute.addChildren([shelvesRoute.addChildren([catalogueRoute, bookRoute]), accountRoute.addChildren([settingsRoute])]),
})
`,
  })

  test('each path is joined to its parent’s; a route named by `id` alone is a layout', () => {
    expect(pages.router).toBe('tanstack-code')
    expect(pages.pages.map((each) => [each.id, each.path, each.name])).toEqual([
      ['layout:', '', undefined],
      ['layout:/_shelves', '/', 'Shelves'],
      ['/', '/', 'Catalogue'],
      ['/account', '/account', undefined],
      ['/account/settings', '/account/settings', 'Settings'],
      ['/books/$bookId', '/books/$bookId', 'BookPage'],
    ])
    expect(page(pages, 'layout:/_shelves').frames).toEqual(['/', '/books/$bookId'])
  })

  test('a page does not reach what its parent route renders', () => {
    expect(uses(page(pages, '/'))).toEqual(['library.book.all'])
    expect(calls(page(pages, '/books/$bookId'))).toEqual(['Book.lend', 'Book.retire'])
    expect(calls(page(pages, '/account/settings'))).toEqual(['exportCatalogue'])
    expect(calls(page(pages, '/account'))).toEqual([])
    // `..` from a nested page is its parent's path
    expect(links(page(pages, '/account/settings'))).toEqual(['/account “Back”'])
  })
})

describe('routes nested in JSX (React Router)', () => {
  const pages = pagesOf({
    ...FEATURES,
    'src/main.tsx': `import { BrowserRouter, Link, NavLink, Outlet, Route, Routes, useNavigate } from 'react-router-dom'
import { BookPage, Catalogue, Settings } from './features'

function Chrome() {
  return (
    <header>
      <NavLink to="/books">All books</NavLink>
      <Outlet />
    </header>
  )
}

function Welcome() {
  const navigate = useNavigate()
  return <button onClick={() => navigate('/books/42')}>Lucky dip</button>
}

function Missing() {
  return <Link to="/">Home</Link>
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Chrome />}>
          <Route index element={<Welcome />} />
          <Route path="books">
            <Route index element={<Catalogue />} />
            <Route path=":bookId" element={<BookPage next="/" />} />
          </Route>
        </Route>
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Missing />} />
      </Routes>
    </BrowserRouter>
  )
}
`,
  })

  test('a route nested in another has its path under it; one with no path is a layout', () => {
    expect(pages.router).toBe('react-router')
    expect(pages.pages.map((each) => [each.path, each.name, each.layout === true])).toEqual([
      ['/', 'Chrome', true],
      ['/', 'Welcome', false],
      ['/*', 'Missing', false],
      ['/books', 'Catalogue', false],
      ['/books/:bookId', 'BookPage', false],
      ['/settings', 'Settings', false],
    ])
    const [chrome] = pages.pages
    // it frames what is nested in it, not the routes beside it
    expect(chrome!.frames).toEqual(['/', '/books', '/books/:bookId'])
    expect(page(pages, '/books/:bookId').params).toEqual(['bookId'])
  })

  test('each page reaches what its element renders; a path with a value in it names its page', () => {
    expect(uses(page(pages, '/books'))).toEqual(['library.book.all'])
    expect(calls(page(pages, '/books/:bookId'))).toEqual(['Book.lend', 'Book.retire'])
    expect(calls(page(pages, '/settings'))).toEqual(['exportCatalogue'])
    // `navigate('/books/42')` leads to the page whose parameter 42 stands for
    expect(links(page(pages, '/'))).toEqual(['/books/:bookId'])
    expect(links(pages.pages[0]!)).toEqual(['/books “All books”'])
    expect(links(page(pages, '/*'))).toEqual(['/ “Home”'])
  })
})

describe('route objects (React Router)', () => {
  const pages = pagesOf({
    ...FEATURES,
    'src/main.tsx': `import { createBrowserRouter, Outlet } from 'react-router-dom'
import { BookPage, Catalogue, Settings } from './features'

function Chrome() {
  return <Outlet />
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: <Chrome />,
    children: [
      { index: true, element: <Catalogue /> },
      { path: 'books/:bookId', element: <BookPage next="/" /> },
      { path: 'settings', Component: Settings },
    ],
  },
])
`,
  })

  test('each object is a page under the object that holds it; an index names the page', () => {
    expect(pages.router).toBe('react-router')
    // a route with an index nested in it frames its routes; the index is the page at its path
    expect(pages.pages.map((each) => [each.id, each.name])).toEqual([
      ['layout:/', 'Chrome'],
      ['/', 'Catalogue'],
      ['/books/:bookId', 'BookPage'],
      ['/settings', 'Settings'],
    ])
    expect(page(pages, 'layout:/').frames).toEqual(['/', '/books/:bookId', '/settings'])
    expect(uses(page(pages, '/'))).toEqual(['library.book.all'])
    expect(calls(page(pages, '/settings'))).toEqual(['exportCatalogue'])
  })
})

describe('no route declaration', () => {
  const pages = pagesOf({
    ...FEATURES,
    'src/main.tsx': `import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BookPage, Catalogue } from './features'

function App() {
  const [tab, setTab] = useState('catalogue')
  return tab === 'catalogue' ? <Catalogue /> : <BookPage next="/" />
}

createRoot(document.getElementById('root')!).render(<App />)
`,
  })

  test('the View is one page holding all its code reaches; nothing is guessed', () => {
    expect(pages.router).toBe('none')
    expect(pages.pages).toHaveLength(1)
    const [whole] = pages.pages
    expect(whole).toMatchObject({ id: '/', path: '/', file: 'src/main.tsx', links: [] })
    expect(calls(whole!)).toEqual(['Book.lend', 'Book.retire'])
    expect(uses(whole!)).toEqual(['library.book.all'])
    // with no page to lead to, a `to` is no link, and none is said to be lost
    expect(whole!.unresolved).toEqual([])
  })
})

describe('a path as a reader names its page', () => {
  test('keeps what a router serves, and only that', () => {
    expect(pagePath('/books/')).toBe('/books')
    expect(pagePath('')).toBe('/')
    expect(pagePath('/books?sort=title#top')).toBe('/books')
    // an underscore is part of a path, unless the path is written as file routes name them
    expect(pagePath('/_health')).toBe('/_health')
    expect(pagePath('/_staff/(admin)/settings', true)).toBe('/settings')
    expect(pagePath('/books_/$bookId/edit', true)).toBe('/books/$bookId/edit')
  })
})

describe('what applications write around their routes', () => {
  const pages = pagesOf({
    ...FEATURES,
    'src/paths.ts': `export const PATHS = { books: '/books', account: '/account' } as const
export const HELP = '/help'
`,
    'src/pages/Help.tsx': `export function Component() {
  return null
}
`,
    'src/main.tsx': `import { Link, Navigate, Route, Routes, useNavigate, useRoutes } from 'react-router-dom'
import { BookPage, Catalogue, Settings } from './features'
import { HELP, PATHS } from './paths'

function Guard({ children }: { children: any }) {
  return children
}

/** Routes of its own, served under the page that renders it. */
function Account() {
  const navigate = useNavigate()
  const trail: { from: string; to: string }[] = []
  trail.push({ from: 'a', to: 'b' })
  const leave = (signedIn: boolean) => navigate(signedIn ? PATHS.books : HELP)
  return (
    <Routes>
      <Route path="settings" element={<Settings />} />
      <Route path="sign-out" element={<a href="/auth/logout">Sign out</a>} />
    </Routes>
  )
}

export function App({ extra }: { extra: string }) {
  let routes = [
    { path: PATHS.books, element: <Guard><Catalogue /></Guard> },
    { path: '/books/:bookId', element: <BookPage next="/" /> },
    { path: \`\${PATHS.account}/*\`, element: <Account /> },
    { path: HELP, lazy: () => import('./pages/Help') },
    { path: extra, element: <Navigate to={PATHS.books} /> },
  ]
  return useRoutes(routes)
}
`,
  })

  test('a path held in a constant is read; a route whose path is computed is said', () => {
    expect(pages.router).toBe('react-router')
    expect(pages.pages.map((each) => each.path)).toEqual([
      '/account/*',
      '/account/settings',
      '/account/sign-out',
      '/books',
      '/books/:bookId',
      '/help',
    ])
    expect(pages.gaps).toEqual([
      {
        file: 'src/main.tsx',
        line: 29,
        reason: 'declares a route whose path the code computes: it is no page read',
      },
    ])
  })

  test('a page is called by what it renders inside a guard, or by the file it loads', () => {
    expect(page(pages, '/books').name).toBe('Catalogue')
    expect(page(pages, '/help').name).toBe('Help')
    expect(page(pages, '/account/*').name).toBe('Account')
  })

  test('routes a page declares for itself are served under its path', () => {
    expect(page(pages, '/account/settings').name).toBe('Settings')
    expect(calls(page(pages, '/account/settings'))).toEqual(['exportCatalogue'])
  })

  test('each side of a choice is a link; an array’s push and a server’s route are none', () => {
    const account = page(pages, '/account/*')
    expect(links(account)).toEqual(['/books', '/help'])
    expect(account.unresolved).toEqual([])
    expect(page(pages, '/account/sign-out').unresolved).toEqual([])
  })
})
