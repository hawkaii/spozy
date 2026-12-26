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
  try {
    const addr = readFileSync(addrFile, "utf8").trim()
    const port = Number(readFileSync(portFile, "utf8").trim())
    if (!addr || !Number.isInteger(port) || port <= 0 || port > 65535) return undefined
    return { addr, port }
  } catch {
    return undefined // Soloist removed the files under our feet
  }
}

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => join(dir, e.name))
  } catch {
    return []
  }
}

/**
 * Every advertised endpoint, preferred first. Files left behind by a crash
 * look like a live endpoint, so callers should try each in turn.
 */
export function discoverEndpoints(
  dataDir: string = process.env.SOLOIST_DATA_DIR ?? defaultDataDir(),
): Endpoint[] {
  const dirs = [dataDir]
  // Soloist started by Spotifast lives under its state dir, per account.
  if (!process.env.SOLOIST_DATA_DIR) {
    for (const root of spotifastSoloistDirs()) {
      dirs.push(...subdirs(root), ...subdirs(join(root, "accounts")))
    }
  }
  return dirs.map(readEndpoint).filter((e): e is Endpoint => e !== undefined)
}

export function discoverEndpoint(dataDir?: string): Endpoint | undefined {
  return discoverEndpoints(dataDir)[0]
}

export function wsUrl(endpoint: Endpoint): string {
  const { addr, port } = endpoint
  const host = addr === "0.0.0.0" ? "127.0.0.1" : addr === "::" ? "::1" : addr
  return `ws://${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}`
}

export type Listener = (event: SoloistEvent) => void

const CONNECT_TIMEOUT_MS = 5000

export class SoloistClient {
  #ws?: WebSocket
  #listeners = new Set<Listener>()
  #closeListeners = new Set<() => void>()
  #connected = false

  get connected(): boolean {
    return this.#connected
  }

  on(listener: Listener): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Fires when an open connection is lost, not after `close()`. */
  onClose(listener: () => void): () => void {
    this.#closeListeners.add(listener)
    return () => this.#closeListeners.delete(listener)
  }

  connect(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.close()
      const ws = new WebSocket(url)
      this.#ws = ws
      const timer = setTimeout(() => ws.close(), CONNECT_TIMEOUT_MS)
      const fail = () => {
        clearTimeout(timer)
        reject(new Error(`could not connect to ${url}`))
      }
      ws.addEventListener("open", () => {
        clearTimeout(timer)
        if (this.#ws !== ws) return
        this.#connected = true
        resolve()
      })
      ws.addEventListener("error", fail)
      ws.addEventListener("close", () => {
        fail() // no-op once resolved
        if (this.#ws !== ws || !this.#connected) return
        this.#connected = false
        for (const listener of this.#closeListeners) listener()
      })
      ws.addEventListener("message", (msg) => this.#dispatch(ws, String(msg.data)))
    })
  }

  #dispatch(ws: WebSocket, data: string): void {
    if (this.#ws !== ws) return
    let event: SoloistEvent
    try {
      event = JSON.parse(data) as SoloistEvent
    } catch {
      return
    }
    if (typeof event?.type !== "string") return
    for (const listener of this.#listeners) listener(event)
  }

  send(command: string, fields: Record<string, unknown> = {}): void {
    if (!this.#ws || !this.#connected) return
    this.#ws.send(JSON.stringify({ type: "command", command, ...fields }))
  }

  close(): void {
    const ws = this.#ws
    this.#ws = undefined
    this.#connected = false
    ws?.close()
  }
}
