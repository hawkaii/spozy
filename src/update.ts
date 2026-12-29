/** `spozy update`: put the latest release in place of this one, with the same installer as the README. */
import { realpathSync } from "node:fs"
import { homedir } from "node:os"
import { join, sep } from "node:path"

const REPO = "hawkaii/spozy"

/** Whether this copy came from the installer. A checkout is updated with git instead. */
export function isInstalled(source = import.meta.dir, env: Record<string, string | undefined> = process.env): boolean {
  try {
    const current = realpathSync(join(env.XDG_DATA_HOME || join(env.HOME || homedir(), ".local/share"), "spozy-app/current"))
    return realpathSync(source).startsWith(current + sep)
  } catch {
    return false // no such folder: never installed
  }
}

/** The newest release's tag, read from where its page redirects: no API, so no rate limit. */
export async function latestTag(request: (url: string, init: RequestInit) => Promise<Response> = fetch): Promise<string> {
  const response = await request(`https://github.com/${REPO}/releases/latest`, { redirect: "manual", signal: AbortSignal.timeout(15_000) })
  const tag = /\/releases\/tag\/(v\d+\.\d+\.\d+)$/.exec(response.headers.get("location") ?? "")?.[1]
  if (!tag) throw new Error("could not find the latest release on GitHub. Try again later.")
  return tag
}

/** Run the installer that belongs to `tag`. It checks the download before it replaces anything. */
async function install(tag: string): Promise<void> {
  const response = await fetch(`https://raw.githubusercontent.com/${REPO}/${tag}/install.sh`, { signal: AbortSignal.timeout(15_000) })
  if (!response.ok) throw new Error(`could not download the installer (${response.status}).`)
  const child = Bun.spawn(["sh"], {
    stdin: new Blob([await response.text()]),
    stdout: "inherit",
    stderr: "inherit",
    env: { ...process.env, SPOZY_VERSION: tag },
  })
  if ((await child.exited) !== 0) throw new Error("the update did not finish. Your current version is still in place.")
}

export type UpdateDeps = { installed: boolean; latest: () => Promise<string>; install: (tag: string) => Promise<void>; say: (text: string) => void }

export async function update(version: string, deps: Partial<UpdateDeps> = {}): Promise<void> {
  const say = deps.say ?? console.log
  if (!(deps.installed ?? isInstalled())) throw new Error("this copy runs from its source. Update it with: git pull && bun install")
  const tag = await (deps.latest ?? latestTag)()
  if (Bun.semver.order(tag.slice(1), version) <= 0) return say(`spozy ${version} is the latest version.`)
  say(`Updating spozy ${version} to ${tag.slice(1)}.`)
  await (deps.install ?? install)(tag)
  say("If spozy is open, quit it with q and start it again.")
}
