/** Turn Soloist entity envelopes into the `Media` the UI draws. */
import type { Media, MediaKind, QueueEntry } from "../contracts"

type Identity = { decorations?: { identity?: { name?: string } } }

export type Entity = {
  uri?: string
  entity_type?: string
  decorations?: {
    identity?: { name?: string }
    creators?: { entity?: Identity & { uri?: string } }[]
    parent?: { entity?: Identity & { uri?: string } }
    playback?: { duration_ms?: number }
    visual_identity?: { cover?: { url?: string; size?: string }[] }
  }
}

const KINDS: readonly MediaKind[] = ["track", "album", "artist", "playlist", "episode"]
const COVER_RANK = ["large", "xlarge", "medium", "default", "small"]
const CACHE_LIMIT = 500

function kindOf(entity: Entity): MediaKind {
  const parts = entity.uri?.split(":") ?? []
  const names = [entity.entity_type?.toLowerCase(), parts[parts.length - 2]]
  return KINDS.find((kind) => names.includes(kind)) ?? "track"
}

function coverOf(entity: Entity): string | undefined {
  const rank = (size = "") => {
    const i = COVER_RANK.indexOf(size.toLowerCase())
    return i < 0 ? COVER_RANK.length : i
  }
  return (entity.decorations?.visual_identity?.cover ?? [])
    .filter((c) => c?.url)
    .sort((a, b) => rank(a.size) - rank(b.size))[0]?.url
}

/** Only the fields the entity actually carries, so they can overlay older ones. */
function fieldsOf(entity: Entity): Partial<Media> {
  const d = entity.decorations ?? {}
  const creators = (d.creators ?? []).map((c) => c.entity)
  const artists = creators.flatMap((c) => (c?.uri && c.decorations?.identity?.name ? [{ name: c.decorations.identity.name, uri: c.uri }] : []))
  const parent = d.parent?.entity
  const all = {
    name: d.identity?.name,
    subtitle: creators.map((c) => c?.decorations?.identity?.name).filter(Boolean).join(", "),
    album: parent?.decorations?.identity?.name,
    albumUri: parent?.uri,
    artistUri: creators[0]?.uri,
    artists: artists.length ? artists : undefined,
    durationMs: d.playback?.duration_ms,
    coverUrl: coverOf(entity),
  }
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined && v !== ""))
}

/**
 * Converter with memory: partial events and nameless queue entries fall back
 * to what was already seen for the same URI.
 */
export function createMediaReader() {
  const seen = new Map<string, Media>()

  function remember(media: Media): Media {
    seen.delete(media.uri)
    seen.set(media.uri, media)
    if (seen.size > CACHE_LIMIT) seen.delete(seen.keys().next().value!)
    return media
  }

  function media(entity: Entity | null | undefined): Media | undefined {
    if (!entity?.uri) return undefined
    const kind = kindOf(entity)
    const known = seen.get(entity.uri)
    const merged: Media = { name: "", subtitle: "", ...known, ...fieldsOf(entity), kind, uri: entity.uri }
    if (merged.name) remember(merged)
    return { ...merged, name: merged.name || `Unknown ${kind}` }
  }

  function queue(entries: unknown): QueueEntry[] {
    if (!Array.isArray(entries)) return []
    return entries.flatMap((raw: { uid?: string; source?: string; item?: Entity }) => {
      // Some queue items carry only their uid, which is then the track URI.
      const uri = raw?.item?.uri ?? (raw?.uid?.startsWith("spotify:") ? raw.uid : undefined)
      const item = media({ ...raw?.item, uri })
      if (!item) return []
      const source = raw.source === "queue" || raw.source === "autoplay" ? raw.source : "context"
      return [{ uid: raw.uid ?? item.uri, source, media: item } satisfies QueueEntry]
    })
  }

  return { media, queue }
}
