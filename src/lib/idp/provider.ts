import { decodeJwt, type JWTPayload } from 'jose'
import { mkdir, readFile, readdir, realpath, unlink } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { z } from 'zod'

import { AstraleError, IdpNotFoundError } from '../../errors'
import {
  atomicWrite,
  IDPS_PATH,
  IDP_SESSIONS_DIR,
  mergeProfiles,
  paths,
  profileFromClaims,
  type IdentityProfile,
} from '../../state/index'
import { credentialLifetimeCovers } from '../credential-lifetime'
import { log } from '../terminal/log'
import { validateName, validateUrl } from '../validation'

/**
 * Thrown when a refresh succeeds but the IdP mints an access token whose `aud`
 * does not match the one the caller requested. Distinct from a transport/grant
 * failure: the session is *healthy*, the IdP simply will not issue that
 * audience (e.g. WorkOS AuthKit ignores the `audience` param and stamps a fixed
 * API audience per environment). Re-login does not help — callers must target
 * an instance whose audience equals `actual`, or reconfigure the IdP/bookmark.
 */
export class IdpAudienceMismatchError extends AstraleError {
  override readonly name = 'IdpAudienceMismatchError'

  constructor(
    readonly requested: string,
    readonly actual: string | undefined,
  ) {
    super(
      'IDP_AUDIENCE_MISMATCH',
      `IdP minted an access token for audience ${actual ?? '(none)'} but ${requested} was required`,
    )
  }
}

/**
 * The mismatch of a target whose address names no organization: no instance answers there, so the
 * IdP kept the session's previous one. The domain is what to check, not the IdP.
 */
export class IdpInstanceUnknownError extends IdpAudienceMismatchError {
  constructor(requested: string, actual: string | undefined) {
    super(requested, actual)
    this.message = `No instance answers at ${URL.parse(requested)?.host ?? requested}.`
  }
}

/** No cached session file exists for the identity — only a login creates one. */
export class IdpSessionMissingError extends AstraleError {
  override readonly name = 'IdpSessionMissingError'

  constructor(readonly identityName: string) {
    super(
      'IDP_SESSION_MISSING',
      `No cached IdP session for "${identityName}"`,
      `Run: astrale auth login --name ${identityName}`,
    )
  }
}

/** The session needs a refresh but never received a refresh token. */
export class IdpSessionNoRefreshTokenError extends AstraleError {
  override readonly name = 'IdpSessionNoRefreshTokenError'

  constructor(readonly identityName: string) {
    super(
      'IDP_SESSION_NO_REFRESH_TOKEN',
      `IdP session for "${identityName}" has no refresh token`,
      `Run: astrale auth login --name ${identityName}`,
    )
  }
}

/**
 * The session was signed in with the application the CLI no longer uses: its cached access tokens
 * still serve until they expire, and only a new login replaces it.
 */
export class IdpSessionRetiredError extends AstraleError {
  override readonly name = 'IdpSessionRetiredError'

  constructor(readonly identityName: string) {
    super(
      'IDP_SESSION_RETIRED',
      `The IdP session for "${identityName}" comes from a sign-in this CLI no longer supports`,
      `Run: astrale auth login --name ${identityName}`,
    )
  }
}

/**
 * A token-endpoint request that the IdP answered with an OAuth error (or that
 * failed at the HTTP layer). Carries the structured OAuth `error` code so
 * callers can tell a definitively dead grant (`invalid_grant`) from a
 * transient outage — the message string alone cannot.
 */
export class OAuthTokenError extends AstraleError {
  override readonly name = 'OAuthTokenError'
  /** OAuth `error` code, e.g. `invalid_grant`. */
  readonly oauthCode?: string
  /** OAuth `error_description`. */
  readonly description?: string
  /** HTTP status of the token response. */
  readonly status?: number

  constructor(args: { code?: string; description?: string; status?: number }) {
    super(
      'IDP_TOKEN_REFUSED',
      `OAuth token request failed: ${args.description ?? args.code ?? `HTTP ${args.status ?? '?'}`}`,
    )
    this.oauthCode = args.code
    this.description = args.description
    this.status = args.status
  }
}

type RefreshFailureKind = 'session-ended' | 'org-rejected' | 'transient' | 'unknown'

/**
 * Classify a `refreshSession` failure so callers only demand a re-login when
 * the grant is actually dead. `org-rejected` = healthy session, wrong/stale
 * org scope (re-login can't fix it); 5xx/429 and fetch-layer failures are
 * transient — the cached session is likely still valid.
 */
export function classifyRefreshFailure(e: unknown): RefreshFailureKind {
  if (e instanceof IdpSessionRetiredError) return 'session-ended'
  if (e instanceof OAuthTokenError) {
    if (
      /not a member of the organization|organization not found/i.test(e.description ?? e.message)
    ) {
      return 'org-rejected'
    }
    if (e.oauthCode === 'invalid_grant') return 'session-ended'
    if (e.status !== undefined && (e.status >= 500 || e.status === 429)) return 'transient'
    return 'unknown'
  }
  if (e instanceof Error) {
    if (e.name === 'AbortError' || e.name === 'TimeoutError') return 'transient'
    // Node's fetch rejects network-layer failures as TypeError.
    if (e instanceof TypeError) return 'transient'
    // Bun stamps codes like ConnectionRefused/ConnectionClosed/FailedToOpenSocket;
    // Node uses the classic ECONN*/ETIMEDOUT family.
    const code = (e as { code?: string }).code
    if (
      typeof code === 'string' &&
      /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|Connection|FailedToOpenSocket|Timeout)/.test(
        code,
      )
    ) {
      return 'transient'
    }
  }
  return 'unknown'
}

export const OidcMetadataSchema = z
  .object({
    issuer: z.string().url(),
    authorization_endpoint: z.string().url().optional(),
    token_endpoint: z.string().url(),
    jwks_uri: z.string().url(),
    device_authorization_endpoint: z.string().url().optional(),
    revocation_endpoint: z.string().url().optional(),
    scopes_supported: z.array(z.string()).optional(),
    grant_types_supported: z.array(z.string()).optional(),
    response_types_supported: z.array(z.string()).optional(),
    code_challenge_methods_supported: z.array(z.string()).optional(),
  })
  .passthrough()

export type OidcMetadata = z.infer<typeof OidcMetadataSchema>

const IdpClientConfigSchema = z
  .object({
    client_id: z.string().optional(),
    client_secret_env: z.string().optional(),
    redirect_uris: z.array(z.string().url()).optional(),
    scope: z.string().optional(),
    public: z.boolean().optional(),
    token_response: z.enum(['oauth', 'workos-authkit']).optional(),
    token_request_format: z.enum(['form', 'json']).optional(),
    workos_application_id: z.string().optional(),
    workos_application_type: z.enum(['oauth', 'm2m']).optional(),
  })
  .passthrough()

export type IdpClientConfig = z.infer<typeof IdpClientConfigSchema>

const IdpIndexEntrySchema = z.object({
  issuer: z.string().url(),
  builtIn: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

const IdpStoreSchema = z.object({
  idps: z.record(z.string(), IdpIndexEntrySchema),
})

type IdpStore = z.infer<typeof IdpStoreSchema>
type IdpIndexEntry = z.infer<typeof IdpIndexEntrySchema>

const IdpSessionSchema = z
  .object({
    identity: z.string(),
    idp: z.string(),
    issuer: z.string().url(),
    subject: z.string(),
    /** OAuth client that issued this session's refresh token. */
    clientId: z.string().optional(),
    audience: z.string().optional(),
    organizationId: z.string().optional(),
    access_token: z.string(),
    id_token: z.string().optional(),
    refresh_token: z.string().optional(),
    token_type: z.string().optional(),
    scope: z.string().optional(),
    expires_at: z.string().optional(),
    claims: z.record(z.string(), z.unknown()).optional(),
    /**
     * Access tokens by audience. WorkOS mints one `aud` per token, so a
     * session juggling several instances would otherwise burn a (single-use)
     * refresh-token rotation on every instance flip. The top-level
     * `access_token`/`expires_at` stay the most recently minted token.
     */
    tokens: z
      .record(
        z.string(),
        z.object({ access_token: z.string(), expires_at: z.string().optional() }).passthrough(),
      )
      .optional(),
    /**
     * Real path of the CLI home that wrote this session. A refresh token works once and the
     * refresh lock lives in the home, so a copy of this file in another home is a second refresher
     * of the same sign-in: whichever home refreshes first signs the other out.
     */
    home: z.string().optional(),
    updatedAt: z.string(),
  })
  .passthrough()

export type IdpSession = z.infer<typeof IdpSessionSchema>

export type TokenResponse = {
  access_token?: string
  accessToken?: string
  id_token?: string
  idToken?: string
  refresh_token?: string
  refreshToken?: string
  token_type?: string
  scope?: string
  expires_in?: number
  expiresIn?: number
  user?: { id?: string; [key: string]: unknown }
  organization_id?: string
  authentication_method?: string
  error?: string
  error_description?: string
  [key: string]: unknown
}

export type IdpConfig = {
  name: string
  entry: IdpIndexEntry
  metadata: OidcMetadata
  client: IdpClientConfig
}

export const BUILTIN_WORKOS_IDP_NAME = 'workos'
const DEFAULT_WORKOS_API_HOST = 'https://api.workos.com'
/**
 * The WorkOS application of the CLI. Its AuthKit sessions are its own: signing out of the console
 * or an instance never ends a CLI login, and a session list can tell a CLI login from a browser.
 */
const DEFAULT_WORKOS_CLIENT_ID = 'client_01M9T693EA51X8V0WJA855VWWY'
/**
 * The "Accounts" organization, which the Admin keeps every account of two organizations or more in
 * (admin `operations/RUNBOOK.md`, *Shared sign-in organization*). Naming it spares them the WorkOS
 * organization picker, whose answer the CLI ignores: it asks a token per organization. It opens no
 * instance.
 */
export const WORKOS_SIGN_IN_ORGANIZATION_ID = 'org_01MAKWSF4H6NR5ARJE0WC2WCXP'
/**
 * The default application of the environment (console, instances), which the CLI used before it had
 * its own. The CLI never sends it: the id only recognizes what an earlier CLI saved, to refuse such
 * a session and to move such a built-in IdP to the CLI's application.
 */
export const LEGACY_WORKOS_CLIENT_ID = 'client_01KC29HET5F3QAQ8GNTPZ7F320'
/** Only a name of the CLI's own: `WORKOS_CLIENT_ID` is the console's and the Admin's setting. */
const WORKOS_CLIENT_ID_ENV_NAME = 'ASTRALE_WORKOS_CLIENT_ID'

declare const __ASTRALE_BUNDLED__: true | undefined

/**
 * The WorkOS host of the built-in IdP. Only a run from source reads `WORKOS_API_HOSTNAME`: a
 * published binary always uses the public WorkOS host, so an environment it runs in cannot point
 * the built-in IdP, which login persists, at another server. The client id stays the CLI's own
 * setting (`ASTRALE_WORKOS_CLIENT_ID`): it names an application of that host, never another host.
 */
export function workosApiHost(
  env: NodeJS.ProcessEnv = process.env,
  bundled = typeof __ASTRALE_BUNDLED__ !== 'undefined',
): string {
  return bundled ? DEFAULT_WORKOS_API_HOST : (env.WORKOS_API_HOSTNAME ?? DEFAULT_WORKOS_API_HOST)
}

/** The built-in IdP with the CLI's own application, the one whose loopback address is registered. */
export function isOwnWorkosClient(idp: IdpConfig, clientId: string): boolean {
  return (
    idp.name === BUILTIN_WORKOS_IDP_NAME &&
    idp.entry.builtIn === true &&
    clientId === DEFAULT_WORKOS_CLIENT_ID
  )
}

function idpMetadataPath(name: string): string {
  return join(paths.idpDir(name), 'metadata.json')
}

function idpClientPath(name: string): string {
  return join(paths.idpDir(name), 'client.json')
}

export function idpSessionPath(identityName: string): string {
  validateName(identityName, 'Identity')
  return paths.idpSession(identityName)
}

export async function readIdpStore(): Promise<IdpStore> {
  try {
    const raw = await readFile(IDPS_PATH, 'utf-8')
    return IdpStoreSchema.parse(JSON.parse(raw))
  } catch (e) {
    if (e instanceof z.ZodError) {
      log.warn(`Invalid IdP index at ${IDPS_PATH} — using empty registry`)
    } else if ((e as { code?: string }).code !== 'ENOENT') {
      log.warn(`Could not read IdP index at ${IDPS_PATH} — using empty registry`)
    }
    return { idps: {} }
  }
}

async function writeIdpStore(store: IdpStore): Promise<void> {
  await mkdir(dirname(IDPS_PATH), { recursive: true })
  await atomicWrite(IDPS_PATH, JSON.stringify(store, null, 2) + '\n')
}

/** The registry entry of `name`, never one inherited from the registry object's prototype. */
function idpEntryIn(store: IdpStore, name: string): IdpIndexEntry | undefined {
  return Object.hasOwn(store.idps, name) ? store.idps[name] : undefined
}

async function readIdpConfig(name: string): Promise<IdpConfig> {
  validateName(name, 'IdP')
  const entry = idpEntryIn(await readIdpStore(), name)
  if (entry === undefined) throw new IdpNotFoundError(name)
  try {
    const [metadataRaw, clientRaw] = await Promise.all([
      readFile(idpMetadataPath(name), 'utf-8'),
      readFile(idpClientPath(name), 'utf-8').catch((e) => {
        if ((e as { code?: string }).code === 'ENOENT') return '{}'
        throw e
      }),
    ])
    const config: IdpConfig = {
      name,
      entry,
      metadata: OidcMetadataSchema.parse(JSON.parse(metadataRaw)),
      client: IdpClientConfigSchema.parse(JSON.parse(clientRaw)),
    }
    return withCurrentBuiltinClient(config)
  } catch (cause) {
    throw new AstraleError(
      'IDP_STATE_INVALID',
      `IdP "${name}" has an unreadable configuration in ${paths.idpDir(name)}.`,
      `Add it again: astrale idp add ${name} --issuer <url>`,
      { cause },
    )
  }
}

export async function readIdpConfigOrBuiltin(
  name: string,
  opts: { clientId?: string; persist?: boolean } = {},
): Promise<IdpConfig> {
  validateName(name, 'IdP')
  if (idpEntryIn(await readIdpStore(), name) !== undefined) return readIdpConfig(name)
  if (name !== BUILTIN_WORKOS_IDP_NAME) throw new IdpNotFoundError(name)
  const builtin = builtinWorkosConfig(opts.clientId)
  return opts.persist ? upsertIdpConfig({ ...builtin, builtIn: true }) : builtin
}

export async function listIdpConfigs(): Promise<IdpConfig[]> {
  const store = await readIdpStore()
  const configs = await Promise.all(
    Object.keys(store.idps).map((name) => readIdpConfig(name).catch(() => undefined)),
  )
  return [
    ...configs.filter((config): config is IdpConfig => config !== undefined),
    ...(store.idps[BUILTIN_WORKOS_IDP_NAME] ? [] : [builtinWorkosConfig()]),
  ]
}

export async function upsertIdpConfig(args: {
  name: string
  metadata: OidcMetadata
  client?: IdpClientConfig
  builtIn?: boolean
}): Promise<IdpConfig> {
  validateName(args.name, 'IdP')
  const store = await readIdpStore()
  const now = new Date().toISOString()
  const existing = idpEntryIn(store, args.name)
  store.idps[args.name] = {
    issuer: args.metadata.issuer,
    builtIn: args.builtIn ?? existing?.builtIn,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
  await mkdir(paths.idpDir(args.name), { recursive: true })
  await Promise.all([
    atomicWrite(idpMetadataPath(args.name), JSON.stringify(args.metadata, null, 2) + '\n'),
    atomicWrite(idpClientPath(args.name), JSON.stringify(args.client ?? {}, null, 2) + '\n'),
    writeIdpStore(store),
  ])
  return readIdpConfig(args.name)
}

export async function removeIdpConfig(name: string): Promise<void> {
  validateName(name, 'IdP')
  const store = await readIdpStore()
  const entry = idpEntryIn(store, name)
  // The built-in IdP is listed before it is ever persisted: it is built in either way.
  if (entry === undefined ? name === BUILTIN_WORKOS_IDP_NAME : entry.builtIn) {
    throw new AstraleError('IDP_BUILT_IN', `Cannot remove built-in IdP "${name}".`)
  }
  if (entry === undefined) throw new IdpNotFoundError(name)
  delete store.idps[name]
  await writeIdpStore(store)
  await unlink(idpMetadataPath(name)).catch(() => undefined)
  await unlink(idpClientPath(name)).catch(() => undefined)
}

export async function fetchOidcMetadata(issuer: string): Promise<OidcMetadata> {
  validateUrl(issuer)
  const discoveryUrl = new URL('/.well-known/openid-configuration', issuer)
  let metadata: OidcMetadata
  try {
    const response = await fetch(discoveryUrl)
    if (!response.ok) throw discoveryFailed(issuer, `HTTP ${response.status}`)
    metadata = OidcMetadataSchema.parse(await response.json())
  } catch (cause) {
    if (cause instanceof AstraleError) throw cause
    const reason =
      cause instanceof z.ZodError ? 'malformed discovery document' : (cause as Error).message
    throw discoveryFailed(issuer, reason, cause)
  }
  if (normalizeIssuer(metadata.issuer) !== normalizeIssuer(issuer)) {
    throw new AstraleError(
      'IDP_ISSUER_MISMATCH',
      `OIDC issuer mismatch: discovery returned ${metadata.issuer}, expected ${issuer}`,
    )
  }
  if (!metadata.device_authorization_endpoint) {
    const oauthMetadata = await fetchOAuthAuthorizationServerMetadata(issuer).catch(() => undefined)
    if (oauthMetadata) metadata = OidcMetadataSchema.parse({ ...metadata, ...oauthMetadata })
  }
  return metadata
}

function discoveryFailed(issuer: string, reason: string, cause?: unknown): AstraleError {
  return new AstraleError(
    'IDP_DISCOVERY_FAILED',
    `OIDC discovery failed for ${issuer}: ${reason}`,
    'Check the issuer URL.',
    cause === undefined ? undefined : { cause },
  )
}

export function workosAuthKitMetadata(
  apiHost = DEFAULT_WORKOS_API_HOST,
  clientId?: string,
): OidcMetadata {
  validateUrl(apiHost)
  const base = normalizeIssuer(apiHost)
  return OidcMetadataSchema.parse({
    issuer: base,
    authorization_endpoint: `${base}/user_management/authorize`,
    token_endpoint: `${base}/user_management/authenticate`,
    device_authorization_endpoint: `${base}/user_management/authorize/device`,
    jwks_uri: clientId ? `${base}/sso/jwks/${clientId}` : `${base}/sso/jwks`,
    grant_types_supported: ['urn:ietf:params:oauth:grant-type:device_code'],
    response_types_supported: ['code'],
  })
}

/** The built-in WorkOS IdP, its client id from the override, the environment or the public CLI client. */
function builtinWorkosConfig(clientIdOverride?: string): IdpConfig {
  const clientId =
    clientIdOverride || process.env[WORKOS_CLIENT_ID_ENV_NAME]?.trim() || DEFAULT_WORKOS_CLIENT_ID
  const apiHost = workosApiHost()
  const now = new Date().toISOString()
  return {
    name: BUILTIN_WORKOS_IDP_NAME,
    entry: { issuer: normalizeIssuer(apiHost), builtIn: true, createdAt: now, updatedAt: now },
    metadata: workosAuthKitMetadata(apiHost, clientId),
    client: {
      client_id: clientId,
      public: true,
      token_response: 'workos-authkit',
      token_request_format: 'json',
    },
  }
}

/**
 * The built-in IdP as an earlier CLI saved it names the environment's default application: it now
 * names the CLI's own (or the override), so a new login moves to it. A client chosen with
 * `astrale idp add` is kept as chosen. Sessions are not affected: each refreshes with its own client.
 */
function withCurrentBuiltinClient(config: IdpConfig): IdpConfig {
  if (
    config.name !== BUILTIN_WORKOS_IDP_NAME ||
    config.entry.builtIn !== true ||
    config.client.client_id !== LEGACY_WORKOS_CLIENT_ID
  ) {
    return config
  }
  const builtin = builtinWorkosConfig()
  if (normalizeIssuer(config.metadata.issuer) !== builtin.metadata.issuer) return config
  return { ...config, metadata: builtin.metadata, client: { ...config.client, ...builtin.client } }
}

/**
 * The client a session refreshes with: the one that signed it in. A session of the built-in IdP
 * that names none predates the CLI's own application, so it is retired like one that names it.
 */
function sessionClientId(
  idp: IdpConfig,
  session: Pick<IdpSession, 'clientId' | 'identity'>,
): string {
  if (idp.name === BUILTIN_WORKOS_IDP_NAME && idp.entry.builtIn === true) {
    if (!session.clientId || session.clientId === LEGACY_WORKOS_CLIENT_ID)
      throw new IdpSessionRetiredError(session.identity)
  }
  return session.clientId ?? requireClientId(idp)
}

async function fetchOAuthAuthorizationServerMetadata(
  issuer: string,
): Promise<Partial<OidcMetadata> | undefined> {
  const discoveryUrl = new URL('/.well-known/oauth-authorization-server', issuer)
  const response = await fetch(discoveryUrl)
  if (!response.ok) return undefined
  const body = (await response.json()) as Partial<OidcMetadata>
  if (typeof body.issuer === 'string' && normalizeIssuer(body.issuer) !== normalizeIssuer(issuer)) {
    return undefined
  }
  return body
}

/** A POST of `params` as a form, or as JSON for an IdP client that declares JSON token requests. */
export function post(params: URLSearchParams, idp?: IdpConfig): RequestInit {
  return idp?.client.token_request_format === 'json'
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(params)),
      }
    : {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params,
      }
}

export async function postForm(url: string, params: URLSearchParams): Promise<TokenResponse> {
  return tokenResponseFrom(await fetch(url, post(params)))
}

export async function tokenResponseFrom(response: Response): Promise<TokenResponse> {
  const text = await response.text()
  let body: TokenResponse = {}
  try {
    body = text ? (JSON.parse(text) as TokenResponse) : {}
  } catch {
    // Non-JSON body (e.g. an HTML 502 from a proxy): surface the HTTP failure,
    // keep a snippet for diagnostics.
    throw new OAuthTokenError({
      status: response.status,
      description: `HTTP ${response.status} — non-JSON response: ${text.slice(0, 200)}`,
    })
  }
  if (!response.ok || body.error) {
    throw new OAuthTokenError({
      code: body.error,
      description: body.error_description,
      status: response.status,
    })
  }
  return body
}

export function tokenExpiresAt(token: TokenResponse): string | undefined {
  const expiresIn =
    typeof token.expires_in === 'number'
      ? token.expires_in
      : typeof token.expiresIn === 'number'
        ? token.expiresIn
        : undefined
  if (typeof expiresIn === 'number') return new Date(Date.now() + expiresIn * 1000).toISOString()
  return tokenExpiresAtFromJwt(token.access_token ?? token.accessToken ?? token.id_token)
}

export function decodeTokenClaims(token: string | undefined): JWTPayload | undefined {
  if (!token) return undefined
  try {
    return decodeJwt(token)
  } catch {
    return undefined
  }
}

export function tokenAudienceMatches(token: string | undefined, audience: string): boolean {
  const actual = decodeTokenClaims(token)?.aud
  if (Array.isArray(actual)) return actual.includes(audience)
  return actual === audience
}

function tokenExpiresAtFromJwt(token: string | undefined): string | undefined {
  const claims = decodeTokenClaims(token)
  return typeof claims?.exp === 'number' ? new Date(claims.exp * 1000).toISOString() : undefined
}

export function normalizeTokenResponse(token: TokenResponse): TokenResponse {
  return {
    ...token,
    access_token: token.access_token ?? token.accessToken,
    id_token: token.id_token ?? token.idToken,
    refresh_token: token.refresh_token ?? token.refreshToken,
  }
}

/**
 * The account profile one token response asserts: WorkOS's user profile first, then the claims of
 * the ID token, then those of the access token. The response comes straight from the token
 * endpoint over TLS, which vouches for it as it does for the tokens.
 */
export function signInProfile(token: TokenResponse): IdentityProfile | undefined {
  return mergeProfiles(
    profileFromClaims(token.user),
    profileFromClaims(decodeTokenClaims(token.id_token)),
    profileFromClaims(decodeTokenClaims(token.access_token)),
  )
}

export function identityNameFromClaims(claims: JWTPayload | undefined, fallback: string): string {
  const preferred = [claims?.email, claims?.preferred_username, claims?.sub, fallback].find(
    (v) => typeof v === 'string' && v.length > 0,
  ) as string
  const normalized = preferred.replace(/[^a-zA-Z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '')
  return normalized || fallback
}

/** The real path of this CLI home: the owner every session saved here records. */
export async function currentHome(): Promise<string> {
  return realpath(paths.home).catch(() => resolve(paths.home))
}

/** Save `session` in this CLI home, which becomes its owner. */
export async function saveIdpSession(session: IdpSession): Promise<void> {
  const path = idpSessionPath(session.identity)
  await mkdir(dirname(path), { recursive: true })
  const owned: IdpSession = { ...session, home: await currentHome() }
  await atomicWrite(path, JSON.stringify(owned, null, 2) + '\n')
}

export async function readIdpSession(identityName: string): Promise<IdpSession | null> {
  return readIdpSessionFile(idpSessionPath(identityName), identityName)
}

/** Where the CLI home `home` keeps the session of `identityName`. */
export function idpSessionPathIn(home: string, identityName: string): string {
  return join(home, relative(paths.home, idpSessionPath(identityName)))
}

/** The session `identityName` holds in the CLI home `home`, read without its lock. */
export async function readIdpSessionIn(
  home: string,
  identityName: string,
): Promise<IdpSession | null> {
  return readIdpSessionFile(idpSessionPathIn(home, identityName), identityName)
}

async function readIdpSessionFile(path: string, identityName: string): Promise<IdpSession | null> {
  try {
    const raw = await readFile(path, 'utf-8')
    return IdpSessionSchema.parse(JSON.parse(raw))
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return null
    if (e instanceof z.ZodError) {
      throw new AstraleError(
        'IDP_SESSION_INVALID',
        `Invalid IdP session cache for "${identityName}"`,
        `Sign in again: astrale auth login --name ${identityName}`,
      )
    }
    throw e
  }
}

export async function deleteIdpSession(identityName: string): Promise<void> {
  await unlink(idpSessionPath(identityName)).catch(() => undefined)
  // The sign-in's last instance listing (`lib/admin/directory-cache.ts`) goes with it.
  await unlink(paths.instanceDirectoryCache(identityName)).catch(() => undefined)
}

export async function listIdpSessions(): Promise<IdpSession[]> {
  const entries = await readdir(IDP_SESSIONS_DIR).catch(() => [] as string[])
  const sessions = await Promise.all(
    entries
      .filter((entry) => entry.endsWith('.json'))
      .map((entry) => readIdpSession(entry.slice(0, -'.json'.length)).catch(() => null)),
  )
  return sessions.filter((session): session is IdpSession => session !== null)
}

export function isSessionExpired(
  session: Pick<IdpSession, 'expires_at'> & { access_token?: string },
  skewMs = 60_000,
): boolean {
  const expiresAt = session.expires_at ?? tokenExpiresAtFromJwt(session.access_token)
  if (!expiresAt) return false
  return new Date(expiresAt).getTime() <= Date.now() + skewMs
}

/**
 * A still-fresh access token usable for `audience`, or undefined when a
 * refresh is needed. Checks the per-audience `tokens` map first, then the
 * top-level token's own `aud` claim. Without an `audience`, freshness of the
 * top-level token is the only requirement.
 */
export function accessTokenForAudience(
  session: IdpSession,
  audience?: string,
  minimumRemainingMs = 60_000,
): string | undefined {
  if (audience === undefined) {
    return tokenHasMinimumLifetime(session, minimumRemainingMs) ? session.access_token : undefined
  }
  const entry = session.tokens?.[audience]
  if (entry && tokenHasMinimumLifetime(entry, minimumRemainingMs)) return entry.access_token
  if (
    tokenHasMinimumLifetime(session, minimumRemainingMs) &&
    tokenAudienceMatches(session.access_token, audience)
  ) {
    return session.access_token
  }
  return undefined
}

/** Prefer the JWT expiration used by delegation; opaque IdP tokens retain their timestamp path. */
function tokenHasMinimumLifetime(
  value: Pick<IdpSession, 'expires_at'> & { access_token: string },
  minimumRemainingMs: number,
): boolean {
  const expiration = decodeTokenClaims(value.access_token)?.exp
  if (typeof expiration === 'number' && Number.isSafeInteger(expiration)) {
    return credentialLifetimeCovers(expiration, Math.ceil(minimumRemainingMs / 1_000))
  }
  return !isSessionExpired(value, minimumRemainingMs)
}

/**
 * Fold a freshly minted access token into the per-audience map under every
 * `aud` it carries, dropping entries that have already expired.
 */
export function withCachedToken(
  tokens: IdpSession['tokens'],
  accessToken: string,
  expiresAt: string | undefined,
): IdpSession['tokens'] {
  const next: NonNullable<IdpSession['tokens']> = {}
  for (const [aud, entry] of Object.entries(tokens ?? {})) {
    if (!isSessionExpired(entry)) next[aud] = entry
  }
  const aud = decodeTokenClaims(accessToken)?.aud
  const audiences = Array.isArray(aud) ? aud : typeof aud === 'string' ? [aud] : []
  for (const audience of audiences) {
    next[audience] = { access_token: accessToken, expires_at: expiresAt }
  }
  return Object.keys(next).length > 0 ? next : undefined
}

export function requireClientId(idp: IdpConfig, override?: string): string {
  const clientId = override ?? idp.client.client_id
  if (!clientId) {
    throw new AstraleError(
      'IDP_CLIENT_ID_MISSING',
      `IdP "${idp.name}" has no client_id.`,
      `Add it again with its client: astrale idp add ${idp.name} --client-id <id>`,
    )
  }
  return clientId
}

export function resolveClientSecret(idp: IdpConfig, overrideEnv?: string): string | undefined {
  const envName = overrideEnv ?? idp.client.client_secret_env
  if (!envName) return undefined
  const secret = process.env[envName]
  if (!secret) {
    throw new AstraleError('ENV_VAR_MISSING', `Client secret env var ${envName} is not set.`)
  }
  return secret
}

/** A refreshed and saved session, with the account profile its IdP asserted in the same answer. */
export type RefreshedSession = {
  readonly session: IdpSession
  readonly profile?: IdentityProfile
}

export async function refreshSession(
  identityName: string,
  session: IdpSession,
  opts: { readonly audience?: string; readonly organizationId?: string } = {},
): Promise<RefreshedSession> {
  if (!session.refresh_token) throw new IdpSessionNoRefreshTokenError(identityName)
  const idp = await readIdpConfig(session.idp)
  const clientId = sessionClientId(idp, session)
  const params = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: session.refresh_token,
    client_id: clientId,
  })
  const audience = opts.audience ?? session.audience
  if (audience) params.set('audience', audience)
  const organizationId = opts.organizationId ?? session.organizationId
  if (organizationId) params.set('organization_id', organizationId)
  const secret = resolveClientSecret(idp)
  if (secret) params.set('client_secret', secret)
  const token = normalizeTokenResponse(
    await tokenResponseFrom(await fetch(idp.metadata.token_endpoint, post(params, idp))),
  )
  if (!token.access_token) {
    throw new AstraleError('IDP_PROTOCOL_ERROR', 'Refresh response did not include access_token.')
  }
  const claims = decodeTokenClaims(token.id_token ?? token.access_token)
  const expiresAt = tokenExpiresAt(token)
  const refused = audience !== undefined && !tokenAudienceMatches(token.access_token, audience)
  const next: IdpSession = {
    ...session,
    clientId,
    access_token: token.access_token,
    id_token: token.id_token ?? session.id_token,
    refresh_token: token.refresh_token ?? session.refresh_token,
    token_type: token.token_type ?? session.token_type,
    scope: token.scope ?? session.scope,
    // A refused audience is never remembered: later refreshes that name none would ask for it again.
    audience: !refused ? audience : session.audience === audience ? undefined : session.audience,
    organizationId: organizationId ?? session.organizationId,
    expires_at: expiresAt,
    tokens: withCachedToken(session.tokens, token.access_token, expiresAt),
    claims: claims ? (claims as Record<string, unknown>) : session.claims,
    updatedAt: new Date().toISOString(),
  }
  // Persist the rotated session BEFORE the audience check. WorkOS refresh tokens
  // are single-use: the token request above already exchanged the old one, so the
  // new refresh_token must be saved even when the audience doesn't match — else
  // the cache is stranded on the now-invalid old token and every subsequent
  // refresh dies with "Refresh token already exchanged".
  await saveIdpSession(next)
  // Only the caller's own audience fails the refresh, never the one the session remembered.
  if (refused && opts.audience !== undefined) {
    const actual = decodeTokenClaims(next.access_token)?.aud
    throw new IdpAudienceMismatchError(
      opts.audience,
      Array.isArray(actual) ? actual.join(', ') : (actual as string | undefined),
    )
  }
  return { session: next, profile: signInProfile(token) }
}

type WorkosApplication = {
  id: string
  client_id?: string
  name?: string
  application_type?: 'oauth' | 'm2m'
  scopes?: string[]
  redirect_uris?: Array<{ uri?: string; default?: boolean }>
  uses_pkce?: boolean
}

export async function fetchWorkosApplication(args: {
  apiKeyEnv: string
  app: string
}): Promise<WorkosApplication> {
  const apiKey = process.env[args.apiKeyEnv]
  if (!apiKey) {
    throw new AstraleError(
      'ENV_VAR_MISSING',
      `WorkOS API key env var ${args.apiKeyEnv} is not set.`,
    )
  }
  const response = await fetch(
    `https://api.workos.com/connect/applications/${encodeURIComponent(args.app)}`,
    {
      headers: { Authorization: `Bearer ${apiKey}` },
    },
  )
  const body = (await response.json()) as {
    error?: string
    message?: string
    connect_application?: WorkosApplication
  } & WorkosApplication
  if (!response.ok) {
    throw new AstraleError(
      'IDP_DISCOVERY_FAILED',
      body.message ?? body.error ?? `WorkOS application fetch failed: HTTP ${response.status}`,
    )
  }
  return body.connect_application ?? body
}

export function normalizeIssuer(value: string): string {
  return value.replace(/\/+$/, '')
}
