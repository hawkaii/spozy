/** Lenient parsing: one bad value falls back to its own default. */
import { z } from "zod"
import type { Settings, SettingsIssue } from "../contracts.ts"
import { settingsSchema } from "./schema.ts"

export type Obj = Record<string, unknown>

export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v)

export const defaultSettings: Settings = settingsSchema.parse({})

/** Objects merge key by key; everything else replaces. `undefined` is skipped. */
export function deepMerge(base: Obj, patch: Obj): Obj {
  const out: Obj = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    const old = Object.hasOwn(out, key) ? out[key] : undefined
    const merged = isObj(value) ? deepMerge(isObj(old) ? old : {}, value) : value
    Object.defineProperty(out, key, { value: merged, enumerable: true, writable: true, configurable: true })
  }
  return out
}

function field(schema: z.ZodType, value: unknown, fallback: unknown, path: string, issues: SettingsIssue[]) {
  if (value === undefined) return structuredClone(fallback)
  const result = schema.safeParse(value)
  if (result.success) return result.data
  issues.push({ path, message: result.error.issues[0]?.message ?? "invalid value" })
  return structuredClone(fallback)
}

function object(shape: Record<string, z.ZodType>, value: unknown, fallback: Obj, path: string, issues: SettingsIssue[]) {
  if (value !== undefined && !isObj(value)) issues.push({ path, message: "expected an object" })
  const source = isObj(value) ? value : {}
  const out: Obj = {}
  for (const [key, schema] of Object.entries(shape)) {
    out[key] = field(schema, source[key], fallback[key], path ? `${path}.${key}` : key, issues)
  }
  return out
}

function keys(value: unknown, issues: SettingsIssue[]): Settings["keys"] {
  if (value === undefined) return {}
  if (!isObj(value)) {
    issues.push({ path: "keys", message: "expected an object" })
    return {}
  }
  const entry = settingsSchema.shape.keys.unwrap().valueType
  const out: [string, string[]][] = []
  for (const [id, raw] of Object.entries(value)) {
    const result = entry.safeParse(raw)
    if (result.success) out.push([id, result.data])
    else issues.push({ path: `keys.${id}`, message: "expected a key or a list of keys" })
  }
  return Object.fromEntries(out)
}

export function parseSettings(raw: Obj): { settings: Settings; issues: SettingsIssue[] } {
  const issues: SettingsIssue[] = []
  const { layout, look, motion, keys: _, ...flat } = settingsSchema.shape
  const d = defaultSettings
  const settings = {
    ...object(flat, raw, d, "", issues),
    layout: object(layout.unwrap().shape, raw.layout, d.layout, "layout", issues),
    look: object(look.unwrap().shape, raw.look, d.look, "look", issues),
    motion: object(motion.unwrap().shape, raw.motion, d.motion, "motion", issues),
    keys: keys(raw.keys, issues),
  } as Settings
  return { settings, issues }
}
