import type { CommandDefinition } from '../../program/index'

import { AstraleError } from '../../errors'
import { saveAdminBookmark, saveAdminUrl } from '../../lib/admin/save'
import { log } from '../../lib/terminal/log'

type AdminUseOpts = {
  url?: string
  name?: string
  kernelIssuer?: string
  domainIssuer?: string
}

export default {
  name: 'use',
  description: 'Set the admin kernel target',
  afterHelpText: `
Behavior:
  The admin target is the admin kernel used by admin-backed commands such as
  \`astrale instance create\`, \`astrale instance list\`, and
  \`astrale instance delete\`. It is independent from the active instance used
  by normal kernel calls.

Examples:
  $ astrale admin use admin
  $ astrale admin use --url https://admin.eu.astrale.ai/api --domain-issuer https://admin.astrale.ai
  $ astrale admin status
`,
  arguments: [{ name: 'bookmark', description: 'Bookmarked admin instance', required: false }],
  options: [
    { flags: '--url <url>', description: 'Direct admin kernel URL' },
    {
      flags: '--name <name>',
      description: 'Friendly name / registration slug for direct URL admin target',
    },
    {
      flags: '--kernel-issuer <url>',
      description: 'Admin Kernel issuer/audience if different from URL',
    },
    {
      flags: '--domain-issuer <url>',
      description: 'Exact native Admin Domain issuer used for token exchange',
    },
  ],
  action: async (bookmark: string | undefined, opts: AdminUseOpts) => {
    if (bookmark && opts.url) {
      throw new AstraleError(
        'INVALID_FLAG',
        'Choose either a bookmark argument or --url, not both.',
      )
    }

    if (opts.url) {
      if (opts.domainIssuer === undefined) {
        throw new AstraleError(
          'MISSING_ARG',
          'Direct Admin targets require --domain-issuer <url> for token exchange.',
        )
      }
      const { url, name, kernelIssuer, domainIssuer } = opts
      const saved = await saveAdminUrl({ url, name, kernelIssuer, domainIssuer })
      log.success(`Admin target: ${saved.name} (${saved.url})`)
      return
    }

    if (!bookmark) {
      throw new AstraleError(
        'MISSING_ARG',
        'Missing admin target.',
        'Use: astrale admin use <bookmark> or astrale admin use --url <url>',
      )
    }

    // A bookmark carries its own name and issuers: say so instead of ignoring the flag.
    const urlOnly = [
      opts.name === undefined ? undefined : '--name',
      opts.kernelIssuer === undefined ? undefined : '--kernel-issuer',
      opts.domainIssuer === undefined ? undefined : '--domain-issuer',
    ].find((flag) => flag !== undefined)
    if (urlOnly !== undefined) {
      throw new AstraleError(
        'INVALID_FLAG',
        `${urlOnly} is only valid with --url: a bookmark has its own name and issuers.`,
        'To change them, bookmark it again: astrale instance bookmark --help',
      )
    }

    const saved = await saveAdminBookmark(bookmark)
    log.success(`Admin target: ${saved.name} (${saved.url})`)
  },
} satisfies CommandDefinition
