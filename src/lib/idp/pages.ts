import { signInProfile, type TokenResponse } from './provider'

/** What the browser shows once the sign-in returned to this machine: one document, no request. */

const STYLE = `:root{color-scheme:light dark;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:Canvas;color:CanvasText}
main{width:min(26rem,calc(100vw - 2rem));padding:2rem;box-sizing:border-box;text-align:center}
svg{width:2.5rem;height:2.5rem}
h1{font-size:1.25rem;margin:1.25rem 0 .5rem;overflow-wrap:anywhere}
h1,p{text-wrap:balance}
p{margin:0;color:color-mix(in srgb,CanvasText 60%,transparent);overflow-wrap:anywhere}`

const MARK =
  '<svg viewBox="0 0 64 64" role="img" aria-label="Astrale"><rect width="64" height="64" rx="14.4" fill="#FF5F00"/><path fill="#fff" fill-rule="evenodd" transform="translate(7.18 9.14) scale(.4964)" d="M68.72 10.18A150 150 0 0 0 93.84 53.7A44 44 0 0 1 75.13 86.12A150 150 0 0 0 24.87 86.12A44 44 0 0 1 6.16 53.7A150 150 0 0 0 31.28 10.18A44 44 0 0 1 68.72 10.18ZM24 50A26 26 0 1 0 76 50A26 26 0 1 0 24 50ZM34 50A16 16 0 1 0 66 50A16 16 0 1 0 34 50Z"/></svg>'

export const PAGE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
}

export function resultPage(title: string, ...lines: string[]): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<style>${STYLE}</style>
<main>${MARK}<h1>${escape(title)}</h1>${lines.map((line) => `<p>${escape(line)}</p>`).join('')}</main>
</html>`
}

export function signedInPage(token: TokenResponse): string {
  const email = signInProfile(token)?.email
  return resultPage(
    'Astrale CLI is signed in',
    ...(email === undefined ? [] : [`As ${email}`]),
    'You can close this tab.',
  )
}

/** The person chose another account than the one asked for: the command saves nothing. */
export function otherAccountPage(token: TokenResponse, expected: { loginHint?: string }): string {
  const email = signInProfile(token)?.email ?? 'Another account'
  return resultPage(
    'Astrale CLI: not the expected account',
    `${email} signed in${expected.loginHint === undefined ? '' : `, but ${expected.loginHint} was expected`}. Nothing was saved. Run the command again from your terminal.`,
  )
}

export function failedPage(): string {
  return resultPage('Astrale CLI sign-in failed', 'Your terminal says why. You can close this tab.')
}

function escape(text: string): string {
  return text.replace(/[&<>"']/gu, (character) => `&#${character.codePointAt(0)};`)
}
