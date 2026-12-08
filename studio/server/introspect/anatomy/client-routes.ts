import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { SOURCE_FILE, listFiles, readTextSafe } from './source'

/** A quoted `/ui/...` key pointing at a component identifier. */
const ROUTE_ENTRY = /['"`](\/ui\/[^'"`]+)['"`]\s*:\s*([A-Za-z_$][\w$.]*)/g

/**
 * The `/ui/…` routes the Domain's client registers, each to its component: a best-effort parse
 * of the route registries in its presentation modules, the files directly under `ui/`. Domains
 * call these maps ROUTES, VIEW_REGISTRY, or another local name; the stable contract is a quoted
 * `/ui/…` key pointing at a component identifier.
 */
export function clientRoutes(root: string): Record<string, string> {
  const srcDir = join(root, 'ui')
  const routes: Record<string, string> = {}
  if (!existsSync(srcDir)) return routes
  for (const file of listFiles(srcDir).filter((name) => SOURCE_FILE.test(name))) {
    for (const [, route, component] of readTextSafe(join(srcDir, file)).matchAll(ROUTE_ENTRY)) {
      routes[route] = component
    }
  }
  return routes
}
