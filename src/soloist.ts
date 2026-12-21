/**
 * Minimal Soloist WebSocket client.
 *
 * Discovery: reads `ws.addr` / `ws.port` from the Soloist data dir
 * (default ~/.local/share/soloist). See:
 * https://developer.spotify.com/personal/documentation/soloist/reference/websocket-api
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export type SoloistEvent = Record<string, unknown> & { type: string }

export interface Endpoint {
  addr: string
  port: number
}

export function defaultDataDir(): string {
  const xdg = process.env.XDG_DATA_HOME
  const base = xdg && xdg.length > 0 ? xdg : join(homedir(), ".local", "share")
  return join(base, "soloist")
}

/** Spotifast keeps its Soloist data (and ws.addr/ws.port) under its state dir. */
function spotifastSoloistDirs(): string[] {
  const xdg = process.env.XDG_STATE_HOME
  const state = xdg && xdg.length > 0 ? xdg : join(homedir(), ".local", "state")
  return [join(state, "spotifast", "soloist")]
}

function readEndpoint(dir: string): Endpoint | undefined {
  const addrFile = join(dir, "ws.addr")
  const portFile = join(dir, "ws.port")
  if (!existsSync(addrFile) || !existsSync(portFile)) return undefined
  const addr = readFileSync(addrFile, "utf8").trim()
  const port = Number(readFileSync(portFile, "utf8").trim())
  if (!addr || !Number.isFinite(port)) return undefined
  return { addr, port }
}

export function discoverEndpoint(
  dataDir: string = process.env.SOLOIST_DATA_DIR ?? defaultDataDir(),
): Endpoint | undefined {
  const direct = readEndpoint(dataDir)
  if (direct) return direct
  // Soloist started by Spotifast lives under its state dir, per account.
  if (!process.env.SOLOIST_DATA_DIR) {
    for (const root of spotifastSoloistDirs()) {
      if (!existsSync(root)) continue
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const ep = readEndpoint(join(root, entry.name))
          if (ep) return ep
        }
      }
      // also check accounts/ subdirectories
      const accounts = join(root, "accounts")
      if (existsSync(accounts)) {
        for (const entry of readdirSync(accounts, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            const ep = readEndpoint(join(accounts, entry.name))
            if (ep) return ep
          }
        }
      }
    }
  }
  return undefined
}

export function wsUrl(endpoint: Endpoint): string {
  return `ws://${endpoint.addr}:${endpoint.port}`
}

export type Listener = (event: SoloistEvent) => void

export class SoloistClient {
  #ws?: WebSocket
  #listeners = new Set<Listener>()
  #connected = false

  get connected(): boolean {
    return this.#connected
  }

  on(listener: Listener): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url)
      this.#ws = ws
      const onOpen = () => {
        this.#connected = true
        ws.removeEventListener("error", onError)
        resolve()
      }
      const onError = (err: Event) => {
        ws.removeEventListener("open", onOpen)
        reject(err)
      }
      ws.addEventListener("open", onOpen, { once: true })
      ws.addEventListener("error", onError, { once: true })
      ws.addEventListener("close", () => {
        this.#connected = false
      })
      ws.addEventListener("message", (msg) => {
        let event: SoloistEvent
        try {
          event = JSON.parse(String(msg.data)) as SoloistEvent
        } catch {
          return
        }
        for (const listener of this.#listeners) listener(event)
      })
    })
  }

  send(command: string, fields: Record<string, unknown> = {}): void {
    if (!this.#ws || !this.#connected) return
    this.#ws.send(JSON.stringify({ type: "command", command, ...fields }))
  }

  close(): void {
    this.#ws?.close()
    this.#ws = undefined
    this.#connected = false
  }
}
