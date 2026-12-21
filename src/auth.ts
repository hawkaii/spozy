/**
 * Spotify Web API OAuth (Authorization Code + PKCE).
 *
 * Used only for search — playback goes through Soloist.
 * Register an app at https://developer.spotify.com/dashboard with the
 * redirect URI http://127.0.0.1:8989/login, then set SPOZY_CLIENT_ID
 * (or write {"clientId": "..."} to ~/.config/spozy/config.json).
 */
import { createHash, randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const AUTH_URL = "https://accounts.spotify.com/authorize"
const TOKEN_URL = "https://accounts.spotify.com/api/token"
const SCOPES = ["user-read-private", "playlist-read-private", "user-library-read"]

export const REDIRECT_URI = "http://127.0.0.1:8989/login"
const REDIRECT_PORT = 8989

export type StoredToken = {
  access_token: string
  refresh_token?: string
  expires_at: number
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
  writeFileSync(tokenPath(), JSON.stringify(token, null, 2), { mode: 0o600 })
}

export function isValid(token: StoredToken | undefined): boolean {
  return Boolean(token && token.access_token && token.expires_at > Date.now() + 30_000)
}

export async function refreshToken(token: StoredToken): Promise<StoredToken | undefined> {
  const id = clientId()
  if (!id || !token.refresh_token) return undefined
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: token.refresh_token,
    client_id: id,
  })
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  if (!res.ok) return undefined
  const data = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
  }
  const next: StoredToken = {
    access_token: data.access_token,
    refresh_token: data.refresh_token ?? token.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
  }
  saveToken(next)
  return next
}

/** Return a valid token, refreshing if needed. */
export async function ensureToken(): Promise<StoredToken | undefined> {
  const token = loadToken()
  if (token && isValid(token)) return token
  if (token?.refresh_token) return refreshToken(token)
  return undefined
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/**
 * Interactive PKCE login: opens the browser and waits for the redirect.
 * Returns the stored token, or undefined if the user aborts / times out.
 */
export async function login(): Promise<StoredToken | undefined> {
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

  const server = Bun.serve({
    port: REDIRECT_PORT,
    hostname: "127.0.0.1",
    fetch(req) {
      const reqUrl = new URL(req.url)
      if (reqUrl.pathname !== "/login") return new Response("not found", { status: 404 })
      const code = reqUrl.searchParams.get("code")
      const gotState = reqUrl.searchParams.get("state")
      if (!code) {
        return new Response("login failed: no code", { status: 400 })
      }
      if (gotState && gotState !== state) {
        return new Response("login failed: state mismatch", { status: 400 })
      }
      if (!gotState) console.error("[spozy] redirect had no state; continuing")
      resolveCode(code)
      return new Response("spozy: login complete, you can close this tab.", {
        headers: { "content-type": "text/plain" },
      })
    },
  })

  let resolveCode!: (code: string) => void
  const codePromise = new Promise<string>((resolve) => {
    resolveCode = resolve
  })

  // Open the browser (best effort).
  try {
    const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open"
    Bun.spawn([opener, url.toString()], { stdout: "ignore", stderr: "ignore" })
  } catch {
    // If no browser opener, the user can copy the URL from the error message.
  }

  console.error(`Open this URL to log in to Spotify:\n\n${url.toString()}\n`)

  const code = await codePromise
  server.stop(true)

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    client_id: id,
    code_verifier: verifier,
  })
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })
  if (!res.ok) {
    throw new Error(`token exchange failed: ${res.status} ${await res.text()}`)
  }
  const data = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
  }
  const token: StoredToken = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
  }
  saveToken(token)
  return token
}
