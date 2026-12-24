import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const skills = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')
const root = join(skills, 'astrale-domain')
const legacyRoot = join(root, 'references', 'legacy')

/** Every Markdown file under a directory, with its path. */
function markdownFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return markdownFiles(path)
    return entry.name.endsWith('.md') ? [path] : []
  })
}

/** The top-level guides of the router, without the `legacy/` folder. */
function guideNames() {
  return readdirSync(join(root, 'references'), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
}

test('the shipped Domain skill avoids removed APIs and private Kernel imports', () => {
  const source = markdownFiles(root)
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')

  // `defineDomain` is current again: astrale-os/sdk#603 (0.6.0-beta.11) gave the name to the Domain
  // definition and removed `defineApplication`.
  for (const removed of [
    'defineApplication',
    'bindWorkflow',
    'remoteMethod',
    'remoteInterface',
    'HandlerOf',
    'frontendArtifact',
    'viteFrontend',
    'viewFor',
    'useTargetPath',
    'useViewsFor',
    'setTarget',
    'pickView',
    'createInlineStep',
    'defineCore',
    'definePolicy',
    'ActionServices',
  ]) {
    assert.doesNotMatch(source, new RegExp(`\\b${removed}\\b`), removed)
  }
  assert.doesNotMatch(
    source,
    /@astrale-os\/sdk\/application\b/,
    'removed @astrale-os/sdk/application',
  )
  assert.doesNotMatch(source, /from ['"]@astrale-os\/kernel-(?:core|dsl)/)
  assert.doesNotMatch(source, /view\(\{[^}]*\btarget\s*:/, 'class-targeted View')
  assert.doesNotMatch(source, /auth:\s*['"](?:required|optional|public)['"]/, 'removed auth mode')
  assert.doesNotMatch(
    source,
    /kernel\.(?:get|getOrThrow|children|neighbors|query|mutate|reconcile)\b/,
  )
  assert.doesNotMatch(source, /wrap every (?:kernel call|effect).*step\.run/i)
  assert.doesNotMatch(source, /return\s*\{\s*deps\s*:/)
  assert.doesNotMatch(source, /context\.work\b/)
  assert.doesNotMatch(source, /context\.activation\b/)
  assert.doesNotMatch(source, /\.union\.(?:invoke|query|mutate)\b/, 'removed union authority mode')
})

test('the shipped skills name Query v7 after the Query, never a recipe', () => {
  const skills = join(root, '..')
  for (const name of readdirSync(skills, { recursive: true })) {
    if (!String(name).endsWith('.md')) continue
    const text = readFileSync(join(skills, String(name)), 'utf8')
    assert.doesNotMatch(text, /recipe/i, String(name))
  }
})

test('the Domain skill router reaches existing reference files without orphaned guides', () => {
  const entrypoint = readFileSync(join(root, 'SKILL.md'), 'utf8')
  const references = [...entrypoint.matchAll(/`(references\/[\w-]+\.md)`/g)].map(
    (match) => match[1],
  )
  assert.ok(references.length > 0, 'the router must expose its guides')
  for (const reference of references) {
    assert.ok(existsSync(join(root, reference)), `broken skill reference: ${reference}`)
  }
  for (const name of guideNames()) {
    assert.ok(references.includes(`references/${name}`), `unreachable guide: ${name}`)
  }
  // The router reaches legacy guides only through the ledger, the index of migrations.
  const legacyLinks = [...entrypoint.matchAll(/references\/legacy\/[\w./-]+/g)].map((m) => m[0])
  assert.deepEqual(
    [...new Set(legacyLinks)],
    existsSync(legacyRoot) ? ['references/legacy/LEDGER.md'] : [],
    'the router links the legacy ledger, no legacy guide',
  )
})

test("legacy guides are deprecated, ledgered and reached only from their target's migration section", (t) => {
  if (!existsSync(legacyRoot)) return t.skip('no legacy guide is left')
  const ledger = readFileSync(join(legacyRoot, 'LEDGER.md'), 'utf8')
  const rows = [...ledger.matchAll(/^\| (L-CLI-\d+) \|(.*)$/gm)]
  const guides = readdirSync(legacyRoot).filter((name) => name !== 'LEDGER.md')
  assert.ok(guides.length > 0, 'an empty legacy folder must be deleted with its ledger')
  const everyPage = markdownFiles(skills)
  for (const name of guides) {
    const guide = readFileSync(join(legacyRoot, name), 'utf8')
    const banner = guide.match(/^# .+\(deprecated\)\n\n> \*\*Deprecated \((L-CLI-\d+)\)\.\*\*/)
    assert.ok(banner, `legacy/${name} opens with its deprecation banner`)
    assert.match(guide, /\*\*Replaced by\*\*/, `legacy/${name} names its replacement`)
    assert.match(guide, /\*\*Removal:\*\*/, `legacy/${name} states its removal condition`)
    const row = rows.find((match) => match[1] === banner[1])
    assert.ok(row, `${banner[1]} has a ledger row`)
    assert.ok(row[2].includes(`(\`legacy/${name}\`)`), `${banner[1]} names legacy/${name}`)
    const seam = row[2].match(/`(references\/[\w-]+\.md)`, its only link/)
    assert.ok(seam, `${banner[1]} names its seam page`)

    // The one link: the seam page's migration section. No other page names the legacy guide.
    for (const path of everyPage) {
      if (path.startsWith(legacyRoot)) continue
      const text = readFileSync(path, 'utf8')
      const mentions = [...text.matchAll(new RegExp(`legacy/${name.replace('.', '\\.')}`, 'g'))]
      if (path !== join(root, seam[1])) {
        assert.equal(mentions.length, 0, `${path} links legacy/${name} outside its seam`)
        continue
      }
      const migration = text.indexOf('\n## Migrating from ')
      assert.ok(migration > 0, `${seam[1]} has a migration section`)
      assert.ok(mentions.length > 0, `${seam[1]} links legacy/${name}`)
      for (const mention of mentions) {
        assert.ok(mention.index > migration, `${seam[1]} links legacy/${name} only when migrating`)
      }
    }
  }
})

test('target guides show only the Roles model of accounts and requirements', () => {
  const legacyNames = [
    /\bmember_of_group\b/,
    /extends:\s*\[\s*S\.classes\.(?:User|Group)\b/,
    /\bShell\.(?:User|Group)\b/,
    /\bownsUserOrGroupClass\b/,
    /\b(?:recordProfile|listEntrypoints|assignViews|claimedEmail|claimedName|creationKey)\b/,
    /\b(?:belongsToGroup|administersShellClass|usesFunction)\b/,
    /requirements\(\{\s*(?:functions|classes|authority|core)\s*:/,
    /\bfunctions:\s*\[\s*K\.functions\./,
    /\bS\.core\.nodes\.(?:admin|member)\b/,
    /\bUser(?:\.static\.methods)?\.invite\b/,
    /\bprofile\.(?:admin|member|guest)\b/,
  ]
  for (const path of markdownFiles(skills)) {
    if (path.startsWith(legacyRoot)) continue
    // A "Migrating from" section names the legacy shape it replaces.
    const text = readFileSync(path, 'utf8').replace(/\n## Migrating from [^]*?(?=\n## |$)/g, '')
    for (const name of legacyNames) assert.doesNotMatch(text, name, `${path}: ${name}`)
  }
  const accounts = readFileSync(join(root, 'references', 'users.md'), 'utf8')
  assert.match(accounts, /check\(hasRole, ref\(/)
  assert.match(accounts, /holds_account/)
  assert.match(accounts, /S\.core\.nodes\['workspace\.admin'\]/)
  assert.match(accounts, /Invitation\.static\.methods\.send/)
  assert.match(accounts, /requirements\.domain/)
})

test('the reorganized guides retain current authority and exact Method semantics', () => {
  const authority = readFileSync(join(root, 'references', 'authority.md'), 'utf8')
  const actions = readFileSync(join(root, 'references', 'actions.md'), 'utf8')
  const schema = readFileSync(join(root, 'references', 'schema.md'), 'utf8')
  const policies = readFileSync(join(root, 'references', 'policies.md'), 'utf8')
  assert.match(
    authority,
    /\| `kernel`, `graph` \| The executor: `kernel.invoke\(\.\.\.\)` acts as the Domain \|/,
  )
  assert.match(authority, /`graph.caller`, `kernel.caller`, `dependencies.<alias>.caller`/)
  assert.match(authority, /None: a call without `as` throws/)
  assert.match(authority, /Use `extends_with` alone/)
  assert.match(actions, /no\s+`expect` or `schemaExpectation` option/)
  assert.match(schema, /Only abstract Method obligations are inherited/)
  assert.match(schema, /A concrete Class can declare `abstract: true`/)
  assert.match(schema, /Use `method.executable`/)
  assert.match(actions, /A\s+missing handler rejects the Runtime/)
  assert.match(schema, /Instance Methods require an instance of their exact declaring Class/)
  assert.match(
    policies,
    /`kernel.auth.register\(\.\.\.\)` admits a caller that extends `identity.registrar`/,
  )
})

test('the guides keep the boundary rules a reader cannot derive', () => {
  const read = (name) => readFileSync(join(root, 'references', name), 'utf8')
  assert.match(read('queries.md'), /identity breaking every tie/)
  assert.match(read('migration.md'), /Past it, the Class is refused\s+`budget-exceeded`/)
  assert.match(
    read('migration.md'),
    /a View renamed, a\s+Class removed, a Core Node no longer declared/,
  )
  assert.match(read('policies.md'), /Revocation lags by up to `maxAge`/)
  assert.match(read('schema.md'), /Only a Function takes bytes/)
  assert.match(read('schema.md'), /A durable callable\s+takes and answers values only/)
  assert.match(read('roles.md'), /Never declare a `call` scope on a Kernel callable/)
  assert.match(read('roles.md'), /`identity.impersonator` \| `Identity.impersonate`/)
  assert.match(
    read('workflows.md'),
    /reads\s+Executions only for Root and a holder of `execution.reader`/,
  )
})

test('the Domain skill teaches only durable Workflows, started by a call or a schedule', () => {
  const source = markdownFiles(root)
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')
  for (const name of ['InlineWorkflowContext', 'createInlineWorkflowRunner']) {
    assert.doesNotMatch(source, new RegExp(`\\b${name}\\b`), name)
  }
  assert.doesNotMatch(source, /\binline\s+Workflows?\b/i, 'inline Workflow')
  assert.doesNotMatch(source, /\bnon-?durable\s+Workflows?\b/i, 'non-durable Workflow')
  assert.doesNotMatch(source, /Workflow\s+is\s+inline\b/i, 'inline Workflow')

  const workflows = readFileSync(join(root, 'references', 'workflows.md'), 'utf8')
  assert.match(
    workflows,
    /A Workflow is durable: its callable declares `execution: \{ durable: true \}`/,
  )
  assert.match(workflows, /A run starts from a call or a schedule: `trigger: onSchedule\(\.\.\.\)`/)
})

test('the skills send a Domain job at fixed times to onSchedule, not to a Services cron', () => {
  const workflows = readFileSync(join(root, 'references', 'workflows.md'), 'utf8')
  assert.match(workflows, /^## On a schedule$/m)
  for (const member of ['Function.schedule', 'Schedule.pause', 'scheduledAt', 'engine.fire']) {
    assert.ok(workflows.includes(member), member)
  }
  assert.match(workflows, /Not a Services cron: a Domain deployment runs none/)
  assert.match(
    readFileSync(join(root, 'SKILL.md'), 'utf8'),
    /a job at fixed times \(`onSchedule`\)/,
  )
  // A Domain release's Service has no cron to move or verify.
  assert.doesNotMatch(readFileSync(join(root, 'references', 'deployment.md'), 'utf8'), /cron/)

  const services = join(skills, 'astrale-services')
  const link = /astrale-domain\/references\/workflows\.md#on-a-schedule/
  for (const file of [
    'SKILL.md',
    'references/service-account-cron.md',
    'references/deployer-agent.md',
  ]) {
    const text = readFileSync(join(services, file), 'utf8')
    assert.match(text, /`trigger: onSchedule\(\.\.\.\)`/, file)
    assert.match(text, link, file)
  }
})

/** Each `policy({ ... })` call in a text, up to its balancing parenthesis. */
function policyDeclarations(text) {
  return [...text.matchAll(/\bpolicy\(\{/g)].map(({ index }) => {
    let depth = 0
    for (let end = index + 'policy'.length; end < text.length; end++) {
      if (text[end] === '(') depth++
      else if (text[end] === ')' && --depth === 0) return text.slice(index, end + 1)
    }
    return text.slice(index)
  })
}

test('target guides declare every Policy input by name, a single one included', () => {
  let declared = 0
  for (const path of markdownFiles(skills)) {
    if (path.startsWith(legacyRoot)) continue
    for (const [, code] of readFileSync(path, 'utf8').matchAll(/```tsx?\n([^]*?)```/g)) {
      for (const declaration of policyDeclarations(code)) {
        declared++
        assert.match(declaration, /\binput:\s*\{/, `${path}: ${declaration}`)
      }
    }
  }
  assert.ok(declared > 0)
})

test('the guides name the installed Domain as requirements.domain', () => {
  for (const name of guideNames()) {
    const source = readFileSync(join(root, 'references', name), 'utf8')
    assert.doesNotMatch(source, /(?:members|granters):\s*\[[^\]]*'domain'/, name)
  }
})

test('the shipped skills mention legacy capability authority only as deprecated', () => {
  const skills = join(root, '..')
  const files = readdirSync(skills, { recursive: true })
    .filter((name) => name.endsWith('.md'))
    .map((name) => join(skills, name))
  for (const path of files) {
    for (const paragraph of readFileSync(path, 'utf8').split(/\n\s*\n/)) {
      if (!/\bcan_(?:use|read|traverse|create|update|delete)\b|\bcanUseSyscall\b/.test(paragraph))
        continue
      assert.match(paragraph, /Deprecated/, `${path} teaches legacy capability authority`)
    }
  }
  const domain = files
    .filter((path) => path.startsWith(root))
    .map((path) => readFileSync(path, 'utf8'))
  for (const source of domain)
    assert.doesNotMatch(source, /requirements\(\{\s*(?:functions|classes|authority|core)\s*:/)
})

test('the skills declare moments, days and lengths of time with the Kernel time kinds', () => {
  const entrypoint = readFileSync(join(root, 'SKILL.md'), 'utf8')
  const schema = readFileSync(join(root, 'references', 'schema.md'), 'utf8')
  for (const kind of ['instant', 'date', 'duration']) {
    assert.match(entrypoint, new RegExp(`schema\\.values\\.${kind}\\b`), `SKILL.md: ${kind}`)
    assert.match(schema, new RegExp(`schema\\.values\\.${kind}\\b`), `schema.md: ${kind}`)
    assert.ok(schema.includes(`\`${kind}()\``), `schema.md: Zod ${kind}`)
  }
  for (const path of markdownFiles(skills)) {
    if (path.split(sep).includes('legacy')) continue
    const text = readFileSync(path, 'utf8')
    // Inside a Zod object a time kind is its helper, never the annotation written by hand.
    assert.doesNotMatch(
      text,
      /x-astrale-value-kind['"]?\s*:\s*['"](?:instant|date|duration)\b/,
      `${path}: hand-written time kind`,
    )
    for (const shape of [
      'toISOString().slice(0, 10)',
      'toISOString().slice(0,10)',
      'z.iso.',
      'z.string().datetime',
      'z.string().date(',
    ]) {
      assert.ok(!text.includes(shape), `${path}: ${shape}`)
    }
  }
})
