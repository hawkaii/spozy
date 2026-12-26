/** Run spozy's demo mode in a real pseudo-terminal and read back what it draws. */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createScreen } from "./screen"

export const DEMO_ENTRY = join(import.meta.dir, "../../src/demo/index.ts")

const KEYS: Record<string, string> = {
  enter: "\r",
  esc: "\x1b",
  tab: "\t",
  "shift-tab": "\x1b[Z",
  space: " ",
  backspace: "\x7f",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
  pageup: "\x1b[5~",
  pagedown: "\x1b[6~",
}

/** A name from KEYS, `ctrl-x`, or the characters themselves. */
export function encodeKey(key: string): string {
  const ctrl = /^ctrl[-+]([a-z])$/i.exec(key)?.[1]
  if (ctrl) return String.fromCharCode(ctrl.toLowerCase().charCodeAt(0) - 96)
  return KEYS[key.toLowerCase()] ?? key
}

export type StartOptions = {
  entry?: string
  /** Run this instead, such as a packed release. */
  command?: string[]
  /** Reuse a demo dir, to check what survives a restart. */
  dir?: string
  kitty?: boolean
  floating?: boolean
}

export type Match = string | RegExp | ((screen: string) => boolean)

/** Long enough for a lone esc to be told apart from an arrow key. */
const KEY_GAP_MS = 60

export async function start(cols: number, rows: number, flags: string[] = [], opts: StartOptions = {}) {
  const home = mkdtempSync(join(tmpdir(), "spozy-e2e-"))
  const dir = opts.dir ?? join(home, "demo")
  const log = join(home, "calls.log")
  let output = ""
  let bytes = 0
  let pty: Bun.Terminal
  const screen = createScreen({ cols, rows, kitty: opts.kitty, floating: opts.floating, reply: (data) => void pty.write(data) })
  const decoder = new TextDecoder()

  pty = new Bun.Terminal({
    cols,
    rows,
    data(_, chunk) {
      bytes += chunk.byteLength
      const text = decoder.decode(chunk, { stream: true })
      output += text
      if (opts.floating && text.includes("\x1b_Gi=4294967290")) pty.write("\x1b_Gi=4294967290;EINVAL: bad\x1b\\")
      screen.term.write(text)
    },
  })
  const cookedFlags = pty.localFlags

  // built from scratch: nothing of the real user's session reaches the app
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    LANG: "C.UTF-8",
    SPOZY_DEMO: "",
  }
  for (const name of ["config", "state", "cache", "data", "runtime"]) {
    env[name === "runtime" ? "XDG_RUNTIME_DIR" : `XDG_${name.toUpperCase()}_HOME`] = join(home, name)
  }

  const started = performance.now()
  const proc = Bun.spawn([...(opts.command ?? [process.execPath, opts.entry ?? DEMO_ENTRY]), ...flags, `--dir=${dir}`, `--log=${log}`], {
    terminal: pty,
    env,
    cwd: home,
  })

  const text = () => screen.text()
  const matches = (match: Match, on: string) =>
    typeof match === "function" ? match(on) : typeof match === "string" ? on.includes(match) : match.test(on)

  async function waitFor(match: Match, timeoutMs = 5000): Promise<string> {
    const until = performance.now() + timeoutMs
    for (;;) {
      const on = text()
      if (matches(match, on)) return on
      const exited = proc.exitCode !== null || proc.signalCode !== null
      if (exited || performance.now() > until) {
        const why = exited ? `app exited (${proc.exitCode ?? proc.signalCode})` : `timed out after ${timeoutMs}ms`
        throw new Error(`${why} waiting for ${match}\n--- screen ---\n${on}\n--- output tail ---\n${output.slice(-600)}`)
      }
      await Bun.sleep(10)
    }
  }

  /** Wait until nothing has been drawn for `quietMs`, or give up (a playing app never settles). */
  async function settle(quietMs = 120, maxMs = 1500): Promise<void> {
    const until = performance.now() + maxMs
    let seen = bytes
    for (let quiet = performance.now(); performance.now() < until; await Bun.sleep(20)) {
      if (bytes !== seen) [seen, quiet] = [bytes, performance.now()]
      else if (performance.now() - quiet >= quietMs) return
    }
  }

  async function press(...keys: string[]): Promise<void> {
    for (const key of keys) {
      pty.write(encodeKey(key))
      await Bun.sleep(KEY_GAP_MS)
    }
  }

  return {
    proc,
    pty,
    dir,
    home,
    term: screen.term,
    started,
    cookedFlags,
    screen: text,
    lines: screen.lines,
    output: () => output,
    bytes: () => bytes,
    waitFor,
    settle,
    press,
    async type(value: string): Promise<void> {
      for (const char of value) {
        pty.write(char)
        await Bun.sleep(15)
      }
    },
    async resize(toCols: number, toRows: number): Promise<void> {
      screen.term.resize(toCols, toRows)
      pty.resize(toCols, toRows)
      // Bun resizes the pty but leaves the signal to us
      proc.kill("SIGWINCH")
      await Bun.sleep(150)
      await settle()
    },
    /** Commands and Web API writes the fakes received. */
    calls(): Record<string, unknown>[] {
      if (!existsSync(log)) return []
      return readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    },
    async stop(): Promise<void> {
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill()
        const gone = await Promise.race([proc.exited.then(() => true), Bun.sleep(1500).then(() => false)])
        if (!gone) proc.kill("SIGKILL")
        await proc.exited
      }
      pty.close()
      screen.term.dispose()
      rmSync(home, { recursive: true, force: true })
    },
  }
}

export type App = Awaited<ReturnType<typeof start>>
