/**
 * Spotify Web API OAuth (Authorization Code + PKCE).
 *
 * Used for search, library and playlists; transport goes through Soloist.
 * Register an app at https://developer.spotify.com/dashboard with the
 * redirect URI http://127.0.0.1:8989/login, then set SPOZY_CLIENT_ID
 * (or write {"clientId": "..."} to ~/.config/spozy/config.json).
 */
import { createHash, randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const AUTH_URL = "https://accounts.spotify.com/authorize"
const TOKEN_URL = "https://accounts.spotify.com/api/token"
export const SCOPES = [
  "user-read-private",
  "user-library-read",
  "playlist-read-private",
  // no endpoint requires it, but without it /me/playlists omits collaborative ones
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
  "user-read-playback-state",
  "user-modify-playback-state",
  // Home sections: recently played, and top songs and artists.
  "user-read-recently-played",
  "user-top-read",
]

export const REDIRECT_URI = "http://127.0.0.1:8989/login"
const REDIRECT_PORT = 8989
const TOKEN_TIMEOUT_MS = 15_000
const LOGIN_TIMEOUT_MS = 5 * 60_000

export type StoredToken = {
  access_token: string
  refresh_token?: string
  expires_at: number
  /** Space-separated granted scopes; absent on tokens saved by older versions. */
  scope?: string
}

/** Scopes only the Home sections need: recently played, and top songs and artists. */
export const HOME_SCOPES = ["user-read-recently-played", "user-top-read"] as const

/** Required scopes the token lacks. All of them when there is no token or no record. */
export function missingScopes(token: StoredToken | undefined = loadToken()): string[] {
  const granted = new Set(token?.scope?.split(" "))
  return SCOPES.filter((scope) => !granted.has(scope))
}

/** True when the saved login cannot read what the Home sections need. */
export function homeScopesMissing(token: StoredToken | undefined = loadToken()): boolean {
  const granted = new Set(token?.scope?.split(" "))
  return HOME_SCOPES.some((scope) => !granted.has(scope))
}

export function configDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME
  return join(xdg && xdg.length > 0 ? xdg : join(homedir(), ".config"), "spozy")
}

export function stateDir(): string {
  const xdg = process.env.XDG_STATE_HOME
  return join(xdg && xdg.length > 0 ? xdg : join(homedir(), ".local", "state"), "spozy")
}

function tokenPath(): string {
  return join(stateDir(), "token.json")
}

export function clientId(): string | undefined {
  if (process.env.SPOZY_CLIENT_ID) return process.env.SPOZY_CLIENT_ID
  const file = join(configDir(), "config.json")
  if (!existsSync(file)) return undefined
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as { clientId?: string }
    return data.clientId
  } catch {
    return undefined
  }
}

export function loadToken(): StoredToken | undefined {
  if (!existsSync(tokenPath())) return undefined
  try {
    return JSON.parse(readFileSync(tokenPath(), "utf8")) as StoredToken
  } catch {
    return undefined
  }
}

function saveToken(token: StoredToken): void {
  const dir = stateDir()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = `${tokenPath()}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(token, null, 2), { mode: 0o600 })
  renameSync(tmp, tokenPath())
}

export function isValid(token: StoredToken | undefined): boolean {
  return Boolean(token && token.access_token && token.expires_at > Date.now() + 30_000)
}

type TokenResponse = {
  access_token: string
  refresh_token?: string
  expires_in: number
  scope?: string
}

function requestToken(params: Record<string, string>, fetchFn: FetchLike): Promise<Response> {
  return fetchFn(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
  })
}

function storeResponse(data: TokenResponse, previous?: StoredToken): StoredToken {
  const token: StoredToken = {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? previous?.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
    scope: data.scope ?? previous?.scope,
  }
  saveToken(token)
  return token
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

let refreshing: Promise<StoredToken | undefined> | undefined

/**
 * Refresh the access token; concurrent callers share one request, because
 * Spotify may rotate the refresh token. Resolves undefined when a new login
 * is needed, rejects on network or server trouble (the token is still good).
 */
export function refreshToken(token: StoredToken, fetchFn: FetchLike = fetch): Promise<StoredToken | undefined> {
  refreshing ??= doRefresh(token, fetchFn).finally(() => {
    refreshing = undefined
  })
  return refreshing
}

async function doRefresh(token: StoredToken, fetchFn: FetchLike): Promise<StoredToken | undefined> {
  const id = clientId()
  if (!id || !token.refresh_token) return undefined
  const res = await requestToken(
    { grant_type: "refresh_token", refresh_token: token.refresh_token, client_id: id },
    fetchFn,
  )
  if (res.status === 429 || res.status >= 500) throw new Error(`token refresh failed: ${res.status}`)
  if (!res.ok) return undefined
  return storeResponse((await res.json()) as TokenResponse, token)
}

/** Return a valid token, refreshing if needed. */
export async function ensureToken(fetchFn: FetchLike = fetch): Promise<StoredToken | undefined> {
  const token = loadToken()
  if (token && isValid(token)) return token
  if (token?.refresh_token) return refreshToken(token, fetchFn)
  return undefined
}

/** A token to replace one the API rejected with 401. */
export async function renewToken(rejected: string, fetchFn: FetchLike = fetch): Promise<StoredToken | undefined> {
  const token = loadToken()
  if (!token) return undefined
  // someone else already replaced it
  if (token.access_token !== rejected && isValid(token)) return token
  return refreshToken(token, fetchFn)
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export type LoginOptions = {
  timeoutMs?: number
  /** Listening port; the redirect URI itself does not change. For tests. */
  port?: number
  open?: (url: string, port: number) => void
  fetch?: FetchLike
}

function openBrowser(url: string): void {
  // `start` is a cmd builtin, and cmd treats a bare & as a command separator
  const command =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url.replace(/&/g, "^&")]
        : ["xdg-open", url]
  try {
    Bun.spawn(command, { stdout: "ignore", stderr: "ignore" })
  } catch {
    // no opener: the URL is printed for the user to copy
  }
}

/**
 * Interactive PKCE login: opens the browser and waits for the redirect.
 * Returns the stored token, or undefined if the user declines or it times out.
 */
export async function login(opts: LoginOptions = {}): Promise<StoredToken | undefined> {
  const id = clientId()
  if (!id) throw new Error("no Spotify client id — set SPOZY_CLIENT_ID or ~/.config/spozy/config.json")

  const verifier = base64url(randomBytes(64))
  const challenge = base64url(createHash("sha256").update(verifier).digest())
  const state = base64url(randomBytes(16))

  const url = new URL(AUTH_URL)
  url.searchParams.set("client_id", id)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("redirect_uri", REDIRECT_URI)
  url.searchParams.set("scope", SCOPES.join(" "))
  url.searchParams.set("code_challenge_method", "S256")
  url.searchParams.set("code_challenge", challenge)
  url.searchParams.set("state", state)

  let finish!: (code: string | undefined) => void
  const redirect = new Promise<string | undefined>((resolve) => {
    finish = resolve
  })

  const server = Bun.serve({
    port: opts.port ?? REDIRECT_PORT,
    hostname: "127.0.0.1",
    fetch(req) {
      const reqUrl = new URL(req.url)
      if (reqUrl.pathname !== "/login") return new Response("not found", { status: 404 })
      const code = reqUrl.searchParams.get("code")
      const error = reqUrl.searchParams.get("error")
      const gotState = reqUrl.searchParams.get("state")
      // A missing state is tolerated on purpose; PKCE still binds the code to us.
      if (gotState && gotState !== state) {
        return new Response("login failed: state mismatch", { status: 400 })
      }
      if (!code) {
        if (error) finish(undefined)
        return new Response(`login failed: ${error ? "access not granted" : "no code"}`, { status: 400 })
      }
      if (!gotState) console.error("[spozy] redirect had no state; continuing")
      finish(code)
      return new Response("spozy: login complete, you can close this tab.", {
        headers: { "content-type": "text/plain" },
      })
    },
  })

  let code: string | undefined
  const timer = setTimeout(() => finish(undefined), opts.timeoutMs ?? LOGIN_TIMEOUT_MS)
  try {
    console.error(`Open this URL to log in to Spotify:\n\n${url.toString()}\n`)
    if (opts.open) opts.open(url.toString(), server.port!)
    else openBrowser(url.toString())
    code = await redirect
  } finally {
    clearTimeout(timer)
    // not forced, so the browser still receives the reply
    server.stop()
  }
  if (!code) return undefined

  const res = await requestToken(
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      client_id: id,
      code_verifier: verifier,
    },
    opts.fetch ?? fetch,
  )
  if (!res.ok) {
    throw new Error(`token exchange failed: ${res.status} ${await res.text()}`)
  }
  return storeResponse((await res.json()) as TokenResponse)
}
