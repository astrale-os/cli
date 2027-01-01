/**
 * Subprocess driver for root-token.test.ts: asks the root token as the CLI does, with the identities
 * and the sign-in of the home ASTRALE_HOME names.
 *
 * Usage: bun root-token.driver.ts <admin kernel> <admin Domain issuer> <kernel>
 */
import { requestRootToken } from '../admin/root-token'

const [adminUrl, domainIssuer, kernel] = process.argv.slice(2) as [string, string, string]
const answer = await requestRootToken(
  { adminUrl, domainIssuer, as: 'alice' },
  kernel,
  async () => ({
    token: 'by-method',
    issuer: kernel,
    expiresAt: 0,
  }),
)
process.stdout.write(answer.token)
