/** Fake fetch and throwaway XDG dirs, so no test touches the network or real files. */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export type Call = { url: URL; method: string; headers: Record<string, string>; body: string }

export function fakeFetch(handler: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fetch = async (url: string, init: RequestInit = {}) => {
    const call = {
      url: new URL(url),
      method: init.method ?? "GET",
      headers: (init.headers ?? {}) as Record<string, string>,
      body: String(init.body ?? ""),
    }
    calls.push(call)
    return handler(call, calls.length - 1)
  }
  return { fetch, calls }
}

export const json = (data: unknown, status = 200, headers?: Record<string, string>) =>
  Response.json(data, { status, headers })

export function tempXdg(): { dir: string; restore: () => void } {
  const keys = ["XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "SPOZY_CLIENT_ID"] as const
  const saved = keys.map((key) => [key, process.env[key]] as const)
  const dir = mkdtempSync(join(tmpdir(), "spozy-test-"))
  process.env.XDG_CONFIG_HOME = join(dir, "config")
  process.env.XDG_STATE_HOME = join(dir, "state")
  process.env.XDG_CACHE_HOME = join(dir, "cache")
  process.env.SPOZY_CLIENT_ID = "test-client"
  return {
    dir,
    restore() {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      rmSync(dir, { recursive: true, force: true })
    },
  }
}
