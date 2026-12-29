/**
 * Pack spozy for this computer's platform into dist/spozy-<os>-<arch>.tar.gz.
 *
 * It holds the app, its libraries and Bun itself, so nothing else is needed to
 * run it. Not a single executable: sharp's native files cannot load from one.
 */
import { $ } from "bun"
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dir, "..")
const name = `spozy-${process.platform}-${process.arch}`
const out = join(root, "dist", name)
const lib = join(out, "lib")

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, "bin"), { recursive: true })
mkdirSync(lib)

// Not bundled: zaly finds its themes, and sharp its native files, by path.
for (const item of ["package.json", "bun.lock", "tsconfig.json", "src"]) cpSync(join(root, item), join(lib, item), { recursive: true })
await $`${process.execPath} install --production --frozen-lockfile`.cwd(lib).quiet()
// Large, and only used by zaly's Markdown maths and by type checking.
for (const pkg of ["@mathjax", "speech-rule-engine", "typescript", "@typescript"]) {
  rmSync(join(lib, "node_modules", pkg), { recursive: true, force: true })
}

cpSync(process.execPath, join(lib, "bun"), { dereference: true })
chmodSync(join(lib, "bun"), 0o755)
writeFileSync(
  join(out, "bin/spozy"),
  `#!/bin/sh
# Follow links, so this works from ~/.local/bin.
self=$0
while [ -h "$self" ]; do
  link=$(readlink "$self")
  case $link in
    /*) self=$link ;;
    *) self=$(dirname "$self")/$link ;;
  esac
done
lib=$(cd "$(dirname "$self")/../lib" && pwd) || exit 1
exec "$lib/bun" "$lib/src/main.ts" "$@"
`,
  { mode: 0o755 },
)

/** The licences of everything installed, which their terms ask us to pass on. */
function licences(modules: string): string {
  const dirs = readdirSync(modules)
    .filter((dir) => !dir.startsWith("."))
    .flatMap((dir) => (dir.startsWith("@") ? readdirSync(join(modules, dir)).map((sub) => join(dir, sub)) : [dir]))
  return dirs
    .flatMap((dir) => {
      const file = readdirSync(join(modules, dir)).find((f) => /^(licen[cs]e|copying)/i.test(f))
      const manifest = join(modules, dir, "package.json")
      if (!existsSync(manifest)) return []
      const { license } = JSON.parse(readFileSync(manifest, "utf8")) as { license?: string }
      return [`==== ${dir} (${license ?? "see below"})\n\n${file ? readFileSync(join(modules, dir, file), "utf8").trim() : ""}\n`]
    })
    .join("\n")
}
writeFileSync(
  join(out, "THIRD-PARTY.txt"),
  `Bun is MIT licensed; see https://bun.com/docs/project/licensing\n\n${licences(join(lib, "node_modules"))}`,
)
cpSync(join(root, "README.md"), join(out, "README.md"))
cpSync(join(root, "LICENSE"), join(out, "LICENSE"))

await $`tar -czf ${`${name}.tar.gz`} ${name}`.cwd(join(root, "dist"))
console.log(join("dist", `${name}.tar.gz`))
