/** Shape of config.json. `bun src/config/schema.ts` regenerates the JSON schema. */
import { join } from "node:path"
import { z } from "zod"

const paneName = z.enum(["library", "main", "queue"])
const width = z.number().int().min(12).max(120)

const keyList = z
  .union([z.string().min(1), z.array(z.string().min(1))])
  .transform((v) => (typeof v === "string" ? [v] : v))

export const settingsSchema = z.object({
  theme: z
    .string()
    .min(1)
    .default("kanagawa-wave")
    .describe('Built-in theme, a file in ~/.config/spozy/themes, "terminal" or "album-art".'),
  background: z.enum(["solid", "transparent", "album-art"]).default("solid"),
  layout: z
    .object({
      panes: z
        .array(paneName)
        .min(1)
        .refine((p) => new Set(p).size === p.length, "a pane is listed twice")
        .default(["library", "main", "queue"])
        .describe("Left to right. A pane left out is hidden."),
      libraryWidth: width.default(28),
      queueWidth: width.default(32),
      player: z.enum(["top", "bottom"]).default("bottom"),
      density: z.enum(["compact", "roomy"]).default("compact"),
      details: z.boolean().default(true),
    })
    .prefault({}),
  look: z
    .object({
      border: z.enum(["rounded", "single", "double", "heavy", "none"]).default("rounded"),
      icons: z.enum(["nerd", "unicode", "ascii"]).default("unicode"),
      progress: z.enum(["line", "block", "dots"]).default("line"),
      artSize: z.enum(["small", "medium", "large", "off"]).default("medium"),
    })
    .prefault({}),
  motion: z
    .object({
      level: z.enum(["full", "reduced", "off"]).default("full").describe("Over SSH, unset means reduced."),
      speed: z.number().min(0.1).max(10).default(1).describe("2 is twice as fast."),
    })
    .prefault({}),
  visualizer: z.boolean().default(false),
  lyrics: z.boolean().default(true),
  leader: z.string().min(1).default("space"),
  leaderTimeoutMs: z.number().int().min(0).max(10_000).default(300),
  keys: z
    .record(z.string(), keyList)
    .default({})
    .describe("Action id -> key or keys. An empty list turns the binding off."),
  pins: z
    .array(
      z.object({
        name: z.string().min(1).max(80),
        uri: z.string().regex(/^spotify:playlist:[A-Za-z0-9]+$/, "not a Spotify playlist link"),
      }),
    )
    .default([])
    .describe("Mixes pinned to Home: paste a Spotify playlist link once, then play it from Home."),
})

export const schemaFile = join(import.meta.dir, "../../schemas/config.schema.json")

export function jsonSchema(): string {
  const file = settingsSchema.extend({
    $schema: z.string().optional(),
    clientId: z.string().optional().describe("Spotify application client id, used to log in."),
  })
  return JSON.stringify(z.toJSONSchema(file, { io: "input" }), null, 2) + "\n"
}

if (import.meta.main) await Bun.write(schemaFile, jsonSchema())
