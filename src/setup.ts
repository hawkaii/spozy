/** `spozy setup`: get everything the player needs, asking only for what is missing. */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { Writable } from "node:stream"
import { clientId, configDir, login, missingScopes, REDIRECT_URI } from "./auth"
import { downloadBuild, findNewestBuild, type BuildStatus } from "./core/updater"
import { logoHeader } from "./logo"
import { soloistKey } from "./start-soloist"

/** A Soloist this close to expiring is replaced during setup. */
const RENEW_DAYS = 14

function ask(question: string, hidden = false): Promise<string> {
  process.stdout.write(question)
  const output = new Writable({
    write(chunk, _, done) {
      if (!hidden) process.stdout.write(chunk)
      done()
    },
  })
  const lines = createInterface({ input: process.stdin, output, terminal: true })
  return new Promise((resolve, reject) => {
    lines.once("SIGINT", () => (lines.close(), reject(new Error("Setup stopped."))))
    lines.question("", (answer) => {
      lines.close()
      if (hidden) process.stdout.write("\n")
      resolve(answer.trim())
    })
  })
}

async function askUntil(question: string, valid: (answer: string) => boolean, wrong: string, hidden = false): Promise<string> {
  for (;;) {
    const answer = await ask(question, hidden)
    if (valid(answer)) return answer
    console.log(wrong)
  }
}

function writePrivate(file: string, text: string): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, text, { mode: 0o600 })
  chmodSync(temp, 0o600)
  renameSync(temp, file)
}

/** Adds the client ID to config.json and keeps every other setting. */
export function saveClientId(id: string): void {
  const file = join(configDir(), "config.json")
  let config: Record<string, unknown> = {}
  if (existsSync(file)) {
    try {
      config = JSON.parse(readFileSync(file, "utf8"))
    } catch {
      throw new Error(`${file} is not valid JSON. Fix it, then run spozy setup again.`)
    }
  }
  writePrivate(file, `${JSON.stringify({ ...config, clientId: id }, null, 2)}\n`)
}

export function saveSoloistKey(key: string): void {
  writePrivate(join(configDir(), "soloist-key"), `${key}\n`)
}

const describe = (build: BuildStatus) =>
  `Soloist ${build.version ?? ""}${build.daysLeft === undefined ? "" : `, works for ${build.daysLeft} more days`}`

/** Download the current Soloist straight from Spotify. */
export async function updateSoloist(): Promise<void> {
  console.log("Downloading Soloist from Spotify…")
  console.log(`Installed ${describe(await downloadBuild())}.`)
  console.log("A Soloist that is already running stays on its old version until it is restarted.")
}

export async function setup(): Promise<void> {
  if (!process.stdin.isTTY) throw new Error("spozy setup asks questions, so run it in a terminal.")
  console.log(logoHeader() + "Setting up spozy. You need Spotify Premium.\n")

  console.log("1. Soloist, Spotify's player")
  const build = await findNewestBuild()
  if (build && !build.expired && (build.daysLeft ?? Infinity) > RENEW_DAYS) console.log(`Found ${describe(build)}.`)
  else await updateSoloist()

  console.log("\n2. Soloist API key")
  if (soloistKey()) console.log("Already saved.")
  else {
    console.log("Open https://developer.spotify.com/dashboard, choose Spotify Soloist API Key and generate one.")
    saveSoloistKey(await askUntil("Paste the key (it stays hidden): ", (a) => /^\S{8,}$/.test(a), "That does not look like a key.", true))
    console.log("Saved.")
  }

  console.log("\n3. Spotify app, for search and playlists")
  if (clientId()) console.log("Already saved.")
  else {
    console.log(`On the same dashboard create an app. Tick Web API and use this redirect URI:\n\n  ${REDIRECT_URI}\n`)
    saveClientId(await askUntil("Paste its Client ID: ", (a) => /^[0-9a-f]{32}$/i.test(a), "A Client ID is 32 letters and digits."))
    console.log("Saved.")
  }

  console.log("\n4. Log in")
  if (!missingScopes().length) console.log("Already logged in.")
  else if (await login()) console.log("Logged in.")
  else throw new Error("The login was declined or timed out. Run spozy login to try again.")

  console.log(`
Done. Start the player with: spozy

The first time, connect it to your account: open Spotify on a phone or computer
on the same network, play a song, and pick "spozy" from the device list.`)
}
