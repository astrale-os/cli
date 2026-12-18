import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { parse } from 'yaml'

import { LATEST_LAG_JOB } from './promote.mjs'

const read = (path) => readFileSync(path, 'utf8')
const workflow = (path) => parse(read(path))

describe('release workflow contract', () => {
  const config = JSON.parse(read('.release-please-config.json'))
  const release = workflow('.github/workflows/release.yml')
  const binary = workflow('.github/workflows/cli-release.yml')
  const ci = workflow('.github/workflows/ci.yml')
  const uiSearch = workflow('.github/workflows/ui-search-contract.yml')

  it('uses Release Please beta versioning and the canonical CLI tag shape', () => {
    assert.equal(config.versioning, 'prerelease')
    assert.equal(config.prerelease, true)
    assert.equal(config['prerelease-type'], 'beta')
    assert.equal(config['tag-separator'], '/')
    assert.equal(config['always-update'], true)
    // GitHub seals an immutable release on publication: Release Please leaves a tagged draft and
    // the binary publisher publishes it once every asset is uploaded.
    assert.equal(config.draft, true)
    assert.equal(config['force-tag-creation'], true)
    assert.deepEqual(
      config['changelog-sections'].find(({ type }) => type === 'docs'),
      { type: 'docs', hidden: true },
    )
  })

  it('keeps distribution standalone-only and opens Release Please automatically', () => {
    const manifest = JSON.parse(read('package.json'))
    assert.equal(manifest.private, true)
    assert.equal(manifest.publishConfig, undefined)
    assert.equal(existsSync('.github/workflows/publish.yml'), false)
    assert.deepEqual(Object.keys(release.on).sort(), ['push', 'workflow_dispatch'])
    assert.deepEqual(release.on.push.branches, ['main'])
    assert.deepEqual(release.on.workflow_dispatch, {})
    assert.equal(binary.on.push, undefined)
    assert.ok(binary.on.workflow_dispatch)
    assert.equal(release.jobs.release.environment, undefined)
    assert.equal(binary.jobs.publish.environment, 'cli-release')
    assert.equal(binary.permissions.contents, 'read')
    assert.equal(binary.jobs.publish.permissions.contents, 'write')

    const owners = read('.github/CODEOWNERS')
    assert.match(owners, /\/\.github\/workflows\/ @madavic @bdjafer/u)
    assert.match(owners, /\/package\.json @madavic @bdjafer/u)
    assert.match(owners, /\/docs\/decisions\/cli-distribution\.md @madavic @bdjafer/u)
  })

  it('runs the binary publisher only after Release Please creates a release', () => {
    const sharedRelease = release.jobs.release.steps.find((step) => step.id === 'release')
    assert.equal(
      sharedRelease.uses,
      'astrale-os/config/.github/actions/release@8e2e2abd0320be0c2f64033916519ab3b66c7dd7',
    )
    assert.equal(
      release.jobs.release.outputs.created,
      '${{ steps.release.outputs.releases_created }}',
    )
    assert.equal(release.jobs.release.outputs.version, '${{ steps.version.outputs.version }}')
    assert.equal(release.jobs.binary.needs, 'release')
    assert.equal(release.jobs.binary.if, "needs.release.outputs.created == 'true'")
    assert.equal(release.jobs.binary.uses, './.github/workflows/cli-release.yml')
    assert.equal(release.jobs.binary.with.version, '${{ needs.release.outputs.version }}')
  })

  it('accepts the Release Please version through a reusable binary workflow', () => {
    assert.equal(binary.on.workflow_call.inputs.version.required, true)
    assert.equal(binary.on.workflow_call.inputs.version.type, 'string')

    const metadata = binary.jobs.publish.steps.find((step) => step.id === 'meta')
    assert.equal(metadata.env.RELEASE_VERSION, '${{ inputs.version }}')
    assert.match(metadata.run, /node scripts\/resolve-cli-release\.mjs/)

    const summary = binary.jobs.publish.steps.at(-1)
    assert.match(summary.run, /ASTRALE_CHANNEL=\$\{\{ steps\.meta\.outputs\.channel \}\} sh/)
  })

  it('moves a channel only as a pointer file, after qualifying the immutable release', () => {
    const steps = binary.jobs.publish.steps
    const index = (name) => steps.findIndex((step) => step.name === name)
    const channel = steps[index('Publish channel pointer')]
    assert.equal(channel.if, "steps.meta.outputs.immutable_tag != ''")
    assert.equal(channel.env.EXPECTED_COMMIT, '${{ steps.source.outputs.sha }}')
    assert.match(
      channel.run,
      /node \.release-tooling\/scripts\/publish-channel-pointer\.mjs "\$CHANNEL" release-assets\/manifest\.json/,
    )
    assert.ok(
      index('Publish immutable version release') < index('Qualify the published version binary') &&
        index('Qualify the published version binary') < index('Publish channel pointer'),
    )
    // GitHub seals an immutable release on any edit: nothing may edit, upload to or retag a channel.
    const workflow = read('.github/workflows/cli-release.yml')
    assert.doesNotMatch(workflow, /Publish channel release/u)
    assert.doesNotMatch(workflow, /--mutable/u)
    assert.doesNotMatch(workflow, /gh release (edit|upload|create) "\$CHANNEL"/u)
    assert.doesNotMatch(workflow, /git\/refs\/tags\/\$CHANNEL/u)
    assert.doesNotMatch(
      read('scripts/promote.mjs'),
      /'release',\s*previous|'edit'|git\/refs\/tags/u,
    )
  })

  it('fails the run while latest lags, in a read-only job whose failure promotion ignores', () => {
    const lag = binary.jobs[LATEST_LAG_JOB]
    assert.equal(lag.needs, 'publish')
    assert.equal(lag.if, "needs.publish.outputs.immutable_tag != ''")
    assert.equal(lag.environment, undefined)
    assert.deepEqual(lag.permissions, { contents: 'read' })
    assert.deepEqual(binary.jobs.publish.outputs, {
      version: '${{ steps.meta.outputs.version }}',
      immutable_tag: '${{ steps.meta.outputs.immutable_tag }}',
    })
    const checkout = lag.steps.find((step) => step.uses?.startsWith('actions/checkout@'))
    assert.equal(checkout.with.path, '.release-tooling')
    const check = lag.steps.at(-1)
    assert.equal(check.env.VERSION, '${{ needs.publish.outputs.version }}')
    assert.equal(check.run, 'node .release-tooling/scripts/latest-lag.mjs "$VERSION"')
    // Only promotion moves latest.
    const channel = binary.jobs.publish.steps.find(
      (step) => step.name === 'Publish channel pointer',
    )
    assert.equal(channel.env.CHANNEL, '${{ steps.meta.outputs.channel }}')
    assert.doesNotMatch(read('.github/workflows/cli-release.yml'), /\blatest\/manifest\.json/u)
  })

  it('delegates immutable and channel asset publication to the qualified helper', () => {
    const immutable = binary.jobs.publish.steps.find(
      (step) => step.name === 'Publish immutable version release',
    )
    const toolingCheckouts = binary.jobs.publish.steps.filter(
      (step) =>
        step.uses?.startsWith('actions/checkout@') && step.with?.path === '.release-tooling',
    )
    assert.equal(toolingCheckouts.length, 1)
    assert.equal(toolingCheckouts[0].with.ref, '${{ github.workflow_sha }}')
    assert.equal(immutable.env.BINARY_VERSION, '${{ steps.meta.outputs.binary_version }}')
    assert.equal(immutable.env.CHANNEL, '${{ steps.meta.outputs.channel }}')
    assert.match(
      immutable.run,
      /node \.release-tooling\/scripts\/publish-release-assets\.mjs "\$TAG" release-assets/,
    )
    assert.match(
      immutable.run,
      /node \.release-tooling\/scripts\/publish-release-assets\.mjs --verify-tag "\$TAG" "\$EXPECTED_COMMIT"/,
    )
    assert.match(immutable.run, /gh release create "\$TAG" --verify-tag --draft/)
    const upload = immutable.run.indexOf('publish-release-assets.mjs "$TAG" release-assets')
    const publish = immutable.run.indexOf('gh release edit "$TAG" --draft=false')
    assert.ok(upload >= 0 && publish > upload, 'assets must be uploaded before publication')
    assert.match(immutable.run, /releases\/tags\/\$TAG" --jq \.immutable/)
    assert.match(immutable.run, /::error::\$TAG is published but not immutable[\s\S]*exit 1/u)
    assert.ok(
      immutable.run.indexOf(' --verify-tag "$TAG" "$EXPECTED_COMMIT"') <
        immutable.run.indexOf('gh release create'),
      'the immutable tag must be verified before a missing release can be created',
    )
    assert.doesNotMatch(immutable.run, /--clobber/)
    assert.doesNotMatch(immutable.run, /release upload .*release-assets\/\*/)
    assert.deepEqual(binary.jobs.publish.concurrency, {
      group: 'cli-release-channel-publication',
      'cancel-in-progress': false,
    })
  })

  it('attests the provenance of every archive before publishing it', () => {
    const steps = binary.jobs.publish.steps
    const attest = steps.findIndex((step) =>
      step.uses?.startsWith('actions/attest-build-provenance@'),
    )
    const publish = steps.findIndex((step) => step.name === 'Publish immutable version release')
    assert.ok(attest >= 0 && attest < publish)
    assert.equal(steps[attest].with['subject-path'], 'release-assets/astrale-*.tar.gz')
    assert.equal(binary.jobs.publish.permissions['id-token'], 'write')
    assert.equal(binary.jobs.publish.permissions.attestations, 'write')
    // A called workflow cannot exceed its caller: Release Please must grant every publish permission.
    for (const [scope, access] of Object.entries(binary.jobs.publish.permissions)) {
      assert.equal(
        release.jobs.binary.permissions?.[scope],
        access,
        `release.yml must grant ${scope}`,
      )
    }
  })

  it('compiles the CI binary without .env or bunfig.toml autoload and checks it', () => {
    const steps = ci.jobs['studio-cold-start'].steps
    const buildIndex = steps.findIndex((step) => step.name === 'Build the binary')
    const build = steps[buildIndex].run
    assert.match(build, /bun build --compile --bytecode --format=esm /)
    assert.match(build, /--no-compile-autoload-dotenv/)
    assert.match(build, /--no-compile-autoload-bunfig/)
    const checkIndex = steps.findIndex(
      (step) => step.run === 'node scripts/qualification/no-cwd-autoload.mjs dist/astrale',
    )
    assert.ok(checkIndex > buildIndex)
  })

  it('builds every supported standalone platform exactly once per release run', () => {
    const platforms = binary.jobs.build.strategy.matrix.include.map(
      ({ target_os: os, target_arch: arch }) => `${os}-${arch}`,
    )
    assert.deepEqual(platforms.sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'])
    const build = binary.jobs.build.steps.find((step) => step.name === 'Build binary').run
    const source = binary.jobs.build.steps.find((step) => step.id === 'source')
    const pack = binary.jobs.build.steps.find((step) => step.name === 'Package asset').run
    assert.equal(binary.env.BUN_VERSION, '1.4.4')
    assert.match(source.run, /git rev-parse HEAD/)
    assert.match(build, /bun scripts\/build-embedded-assets\.ts/)
    assert.doesNotMatch(build, /bun scripts\/build-viewer\.ts/)
    assert.doesNotMatch(build, /bun run --cwd studio build/)
    assert.doesNotMatch(build, /bun scripts\/generate-embedded-assets\.ts/)
    assert.doesNotMatch(build, /git diff .*src\/generated\/embedded-assets\.ts/)
    assert.match(build, /bun build --compile --bytecode --format=esm /)
    assert.match(build, /--no-compile-autoload-dotenv/)
    assert.match(build, /--no-compile-autoload-bunfig/)
    assert.match(
      build,
      /if \[ "\$\{\{ matrix\.target_os \}\}" = darwin \]; then[\s\S]*codesign --verify --strict --verbose=4 dist\/astrale\s+fi/u,
    )
    assert.match(
      build,
      /if \[ "\$\{\{ matrix\.target_arch \}\}" = x64 \]; then\s+codesign --force --sign - dist\/astrale\s+fi/u,
    )
    assert.ok(build.indexOf('bun build --compile') < build.indexOf('codesign --force'))
    assert.ok(build.indexOf('codesign --force') < build.indexOf('codesign --verify'))
    assert.ok(build.indexOf('codesign --verify') < build.indexOf('./dist/astrale --version'))
    assert.match(
      pack,
      /if \[ "\$\{\{ matrix\.target_os \}\}" = darwin \]; then\s+codesign --verify --strict --verbose=4 dist\/archive-check\/astrale\s+fi/u,
    )
    assert.ok(pack.indexOf('tar -xzf') < pack.indexOf('codesign --verify'))
    assert.ok(
      pack.indexOf('codesign --verify') < pack.indexOf('./dist/archive-check/astrale --version'),
    )
    assert.match(build, /--define '__ASTRALE_BUNDLED__=true'/)
    assert.match(
      build,
      /--define '__ASTRALE_SOURCE_REVISION__="\$\{\{ steps\.source\.outputs\.sha \}\}"'/,
    )
    assert.match(pack, /node scripts\/package-release-asset\.mjs dist\/astrale "\$asset.tar.gz"/u)
    assert.deepEqual(
      pack
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('tar ')),
      [
        `tar -tzf "$asset.tar.gz" | cmp - dist/archive-entries`,
        `tar -xzf "$asset.tar.gz" -C dist/archive-check`,
      ],
    )
    assert.match(pack, /cmp dist\/astrale dist\/archive-check\/astrale/)
    assert.match(pack, /test -x dist\/archive-check\/astrale/)
    assert.doesNotMatch(pack, /viewer/)
  })

  it('publishes only the single-executable release format', () => {
    const manifest = binary.jobs.publish.steps.find(
      (step) => step.name === 'Generate update manifest',
    ).run
    assert.doesNotMatch(manifest, /schemaVersion/u)
    assert.match(manifest, /"binaryVersion"/u)
    assert.match(manifest, /"sha256"/u)
    assert.doesNotMatch(readFileSync('.github/workflows/cli-release.yml', 'utf8'), /cloudflared/iu)
  })

  it('generates ignored embedded assets before source verification', () => {
    const manifest = JSON.parse(read('package.json'))
    assert.equal(manifest.scripts['assets:ensure'], 'bun scripts/build-embedded-assets.ts')
    assert.match(manifest.scripts.typecheck, /^pnpm run assets:ensure &&/u)
    assert.match(manifest.scripts.test, /^pnpm run assets:ensure &&/u)
    assert.match(manifest.scripts['test:watch'], /^pnpm run assets:ensure &&/u)

    const generateIndex = ci.jobs.compatibility.steps.findIndex(
      (step) => step.name === 'Generate embedded assets',
    )
    const typecheckIndex = ci.jobs.compatibility.steps.findIndex(
      (step) => step.name === 'Typecheck',
    )
    assert.ok(generateIndex >= 0 && generateIndex < typecheckIndex)
    assert.equal(ci.jobs.compatibility.steps[generateIndex].run, 'pnpm assets:ensure')
    assert.equal(
      ci.jobs.compatibility.steps.some((step) => step.name === 'Check embedded assets are current'),
      false,
    )

    const releaseGenerate = binary.jobs.test.steps.find(
      (step) => step.name === 'Generate embedded assets',
    )
    assert.equal(releaseGenerate.run, 'pnpm assets:ensure')
    assert.match(read('.gitignore'), /^src\/generated\/embedded-assets\.ts$/mu)
    assert.equal(existsSync('src/generated/embedded-assets.d.ts'), true)
  })

  it('qualifies the current UI producer through the exact CLI search consumer', () => {
    assert.equal(ci.jobs['ui-search-contract'].uses, './.github/workflows/ui-search-contract.yml')
    assert.equal(ci.jobs['ui-search-contract'].with['ui-ref'], 'main')
    assert.equal(uiSearch.on.workflow_call.inputs['ui-ref'].required, true)
    assert.deepEqual(uiSearch.on.workflow_dispatch, {})
    const providerCheckout = uiSearch.jobs['provider-consumer'].steps.find(
      (step) => step.with?.repository === 'astrale-os/ui',
    )
    assert.equal(
      providerCheckout.with.ref,
      "${{ github.event_name == 'workflow_dispatch' && 'main' || inputs.ui-ref }}",
    )
    const qualification = uiSearch.jobs['provider-consumer'].steps.find(
      (step) => step.name === 'Qualify exact UI producer through the CLI consumer',
    )
    assert.match(qualification.run, /pnpm qualification:ui-search/u)
  })

  it('rebuilds pinned embedded inputs before compiling a development bundle', () => {
    const build = read('scripts/build.ts')
    assert.ok(
      build.indexOf('await buildEmbeddedAssets()') <
        build.indexOf('const result = await Bun.build'),
    )

    const embedded = read('scripts/build-embedded-assets.ts')
    assert.match(embedded, /readFile\(new URL\('\.\.\/\.bun-version'/)
    assert.match(embedded, /Bun\.version !== expectedBun/)
    assert.match(embedded, /embeddedAssetCacheIsCurrent/)

    const cache = read('scripts/embedded-assets-cache.ts')
    assert.match(cache, /node_modules.*\.cache.*astrale-cli/su)
    assert.match(cache, /new Bun\.Transpiler/)

    const entrypoint = read('bin/astrale.ts')
    assert.match(entrypoint, /typeof __ASTRALE_BUNDLED__ === 'undefined'/)
    assert.match(entrypoint, /buildEmbeddedAssets/)
    assert.match(build, /__ASTRALE_BUNDLED__/)
  })

  it('qualifies skill reconciliation before and after publishing', () => {
    const buildQualification = binary.jobs.build.steps.find(
      (step) => step.name === 'Qualify skill update with the built binary',
    )
    assert.equal(buildQualification.env.ASTRALE_E2E_CLI, './dist/astrale')
    assert.equal(
      buildQualification.env.ASTRALE_E2E_SOURCE_REVISION,
      '${{ steps.source.outputs.sha }}',
    )
    assert.match(buildQualification.run, /pnpm test:skills-e2e/)
    assert.match(
      buildQualification.run,
      /node scripts\/qualification\/standalone-upgrade-e2e\.mjs dist\/astrale dist\/astrale/u,
    )

    const publishedQualification = binary.jobs.publish.steps.find(
      (step) => step.name === 'Qualify the published version binary',
    )
    assert.match(publishedQualification.run, /gh release download "\$TAG"/)
    assert.match(publishedQualification.run, /astrale-linux-x64\.tar\.gz/)
    assert.match(publishedQualification.run, /scripts\/qualification\/skills-update-e2e\.mjs/)
    assert.equal(
      publishedQualification.env.ASTRALE_E2E_SOURCE_REVISION,
      '${{ steps.source.outputs.sha }}',
    )

    const publishNode = binary.jobs.publish.steps.find((step) =>
      step.uses?.startsWith('actions/setup-node@'),
    )
    assert.equal(publishNode.with['node-version-file'], '.nvmrc')
  })

  it('installs one executable and delegates skill configuration', () => {
    const installer = read('install.sh')
    assert.doesNotMatch(installer, /install -m 0644 .*viewer/)
    assert.match(installer, /"\$archive_files" = "astrale"/u)
    assert.match(installer, /exec "\$install_dir\/astrale" skills configure --source install/)
    assert.match(installer, /<\/dev\/tty >\/dev\/tty 2>&1/)
    assert.doesNotMatch(installer, /astrale" skills update --json/)
  })

  it('pins every external action to one immutable revision', () => {
    for (const [name, document] of Object.entries({ release, binary, ci, uiSearch })) {
      for (const job of Object.values(document.jobs)) {
        for (const step of job.steps ?? []) {
          if (typeof step.uses !== 'string' || step.uses.startsWith('./')) continue
          assert.match(step.uses, /@[0-9a-f]{40}$/u, `${name} leaves ${step.uses} mutable`)
          if (step.uses.startsWith('actions/checkout@')) {
            assert.equal(
              step.with?.['persist-credentials'],
              false,
              `${name} checkout must not persist credentials`,
            )
            if (name === 'binary') {
              if (step.with?.path === '.release-tooling') {
                assert.equal(step.with.ref, '${{ github.workflow_sha }}')
              } else {
                assert.equal(
                  step.with?.ref,
                  "${{ inputs.version != '' && format('refs/tags/cli/v{0}', inputs.version) || github.sha }}",
                  'binary recovery must build its requested immutable tag',
                )
              }
            }
          }
        }
      }
    }
  })

  it('defaults standalone installs to latest while retaining the channel override', () => {
    const installer = read('install.sh')
    assert.equal(installer.match(/\$\{ASTRALE_CHANNEL:-latest\}/g)?.length, 2)
    assert.doesNotMatch(installer, /\$\{ASTRALE_CHANNEL:-alpha\}/)
  })

  it('documents and enforces the permanent standalone-only policy', () => {
    const guide = read('docs/release.md')
    const decision = read('docs/decisions/cli-distribution.md')
    const readme = read('README.md')
    const update = read('src/lib/update.ts')
    assert.match(guide, /distributed only as a standalone executable/)
    assert.match(guide, /must never be\s+published again/)
    assert.match(guide, /Every push to\s+`main` runs \*\*Release Please\*\*/)
    assert.match(guide, /No manual dispatch or environment approval gates that\s+pull request/)
    assert.match(guide, /protected `cli-release` publication job/)
    assert.match(guide, /Bun\s+1\.4\.4/)
    assert.match(decision, /one consumer distribution/)
    assert.match(decision, /permanently discontinued/)
    assert.match(decision, /Every push to `main` runs Release Please automatically/)
    assert.match(readme, /distributed only as this standalone executable/)
    assert.doesNotMatch(readme, /@astrale-os\/cli@/)
    assert.doesNotMatch(update, /registry\.npmjs\.org/)
    assert.doesNotMatch(update, /packageManagedInstallCommand/)
  })
})
