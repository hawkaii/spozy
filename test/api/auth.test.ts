import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ensureToken, loadToken, login, missingScopes, renewToken, SCOPES, stateDir, type StoredToken } from "../../src/auth"
import { fakeFetch, json, tempXdg } from "./helpers"

let xdg: ReturnType<typeof tempXdg>
beforeEach(() => {
  xdg = tempXdg()
})
afterEach(() => xdg.restore())

function store(token: Partial<StoredToken>) {
  mkdirSync(stateDir(), { recursive: true })
  writeFileSync(join(stateDir(), "token.json"), JSON.stringify({ access_token: "old", refresh_token: "r", expires_at: 0, ...token }))
}

test("missingScopes treats no token or no scope record as everything missing", () => {
  expect(missingScopes()).toEqual(SCOPES)
  store({})
  expect(missingScopes()).toEqual(SCOPES)
  store({ scope: SCOPES.slice(1).join(" ") })
  expect(missingScopes()).toEqual([SCOPES[0]!])
})

test("concurrent calls share one refresh and keep the refresh token and scope", async () => {
  store({ scope: "a b" })
  const { fetch, calls } = fakeFetch(async () => json({ access_token: "new", expires_in: 3600 }))
  const tokens = await Promise.all([ensureToken(fetch), ensureToken(fetch), renewToken("old", fetch)])
  expect(calls).toHaveLength(1)
  expect(tokens.map((t) => t?.access_token)).toEqual(["new", "new", "new"])
  expect(loadToken()).toMatchObject({ refresh_token: "r", scope: "a b" })
  expect(statSync(join(stateDir(), "token.json")).mode & 0o777).toBe(0o600)
  // a late 401 for the old token does not refresh again
  await renewToken("old", fetch)
  expect(calls).toHaveLength(1)
})

test("a rejected refresh means log in again; a server error keeps the token", async () => {
  store({})
  expect(await ensureToken(fakeFetch(() => json({ error: "invalid_grant" }, 400)).fetch)).toBeUndefined()
  await expect(ensureToken(fakeFetch(() => json({}, 503)).fetch)).rejects.toThrow("503")
  expect(readFileSync(join(stateDir(), "token.json"), "utf8")).toContain("old")
})

const redirect = (port: number, query: string) => void fetch(`http://127.0.0.1:${port}/login?${query}`)
const tokens = () => fakeFetch(() => json({ access_token: "a", refresh_token: "r", expires_in: 3600, scope: SCOPES.join(" ") }))

test("login stores the granted scopes", async () => {
  const fake = tokens()
  const token = await login({
    port: 0,
    fetch: fake.fetch,
    open: (url, port) => redirect(port, `code=c&state=${new URL(url).searchParams.get("state")}`),
  })
  expect(token?.access_token).toBe("a")
  expect(missingScopes()).toEqual([])
})

test("login still accepts a redirect with no state", async () => {
  const token = await login({ port: 0, fetch: tokens().fetch, open: (_, port) => redirect(port, "code=c") })
  expect(token?.access_token).toBe("a")
})

test("login gives up after the timeout, a wrong state included", async () => {
  const fake = tokens()
  const token = await login({ port: 0, timeoutMs: 100, fetch: fake.fetch, open: (_, port) => redirect(port, "code=c&state=bad") })
  expect(token).toBeUndefined()
  expect(fake.calls).toHaveLength(0)
})

test("login ends when the user declines", async () => {
  expect(await login({ port: 0, open: (_, port) => redirect(port, "error=access_denied") })).toBeUndefined()
})
