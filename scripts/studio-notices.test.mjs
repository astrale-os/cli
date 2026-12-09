import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import { checkNotices, demoteHeadings, studioSection } from './studio-notices.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

describe("Domain Studio's notices in the CLI's", () => {
  it("hold the installed Studio's license and notices", () => {
    const result = checkNotices(root)
    assert.ok(result.ok, result.reason)
  })

  it("nest Studio's headings under its section, leaving its license texts as they are", () => {
    const section = studioSection({
      version: '1.2.3',
      license: 'Terms\n```\nquoted\n```',
      notices:
        '# Third-Party Notices\n\n## Packages\n\n```text\n# MIT License\n```\n\n### a 1.0.0\n',
    })
    assert.match(section, /`@astrale-os\/studio` 1\.2\.3/u)
    // the license, fenced past the fence it holds
    assert.match(section, /````text\nTerms\n```\nquoted\n```\n````/u)
    assert.doesNotMatch(section, /^# Third-Party Notices$/mu)
    assert.match(section, /^#### Packages$/mu)
    assert.match(section, /^##### a 1\.0\.0$/mu)
    assert.match(section, /^# MIT License$/mu)
    assert.equal(demoteHeadings('###### deep', 2), '###### deep')
  })
})
