/** What all popups share: the context, options and the set of open popups. */
import { signal } from "@zaly/tui"
import type { AppContext } from "../context"

export type PopupOptions = {
  debounceMs?: number
  toastMs?: number
  errorToastMs?: number
  /** Cover url -> local file. */
  cover?: (url: string) => Promise<string | undefined>
  copy?: (text: string) => void | Promise<void>
}

export type Open = { close(): void }

export function createHost(ctx: AppContext, opts: PopupOptions = {}) {
  const open = new Map<string, Open>()
  const [isOpen, setOpen] = signal(false)
  return {
    ctx,
    opts,
    isOpen,
    has: (id: string) => open.has(id),
    get depth() {
      return open.size
    },
    add(id: string, popup: Open) {
      open.get(id)?.close()
      open.set(id, popup)
      setOpen(true)
    },
    remove(id: string, popup: Open) {
      if (open.get(id) !== popup) return
      open.delete(id)
      setOpen(open.size > 0)
    },
    close: (id: string) => open.get(id)?.close(),
  }
}

export type Host = ReturnType<typeof createHost>
