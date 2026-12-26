/** Cursor and scroll position of a list; drawing is up to the popup. */

export function createList(selectable: (index: number) => boolean = () => true) {
  let index = 0
  let offset = 0
  let count = 0
  let drawn = false

  function settle(from: number, step: 1 | -1): number {
    for (let i = from; i >= 0 && i < count; i += step) if (selectable(i)) return i
    for (let i = from; i >= 0 && i < count; i -= step) if (selectable(i)) return i
    return 0
  }

  const list = {
    get index() {
      return index
    },
    setCount(next: number) {
      count = next
      index = settle(Math.min(index, Math.max(0, count - 1)), 1)
    },
    set(next: number) {
      const at = Math.max(0, Math.min(count - 1, next))
      index = settle(at, next >= index ? 1 : -1)
    },
    move(delta: number) {
      list.set(index + delta)
    },
    top() {
      offset = 0
      index = settle(0, 1)
    },
    bottom() {
      index = settle(count - 1, -1)
    },
    /** The rows to draw, scrolled so the cursor shows, with its group header if possible. */
    window(height: number): { start: number; end: number } {
      if (height <= 0) return { start: 0, end: 0 }
      let lead = index
      while (lead > 0 && !selectable(lead - 1)) lead--
      if (index - lead >= height) lead = index
      // Open with the cursor mid-list, so there is context on both sides.
      if (!drawn) offset = index - Math.floor(height / 2)
      drawn = true
      if (lead < offset) offset = lead
      if (index >= offset + height) offset = index - height + 1
      offset = Math.max(0, Math.min(offset, count - height))
      return { start: offset, end: Math.min(count, offset + height) }
    },
    /** The shared movement actions. False for anything else. */
    apply(id: string | undefined, page: number): boolean {
      if (id === "list.down") list.move(1)
      else if (id === "list.up") list.move(-1)
      else if (id === "list.top") list.top()
      else if (id === "list.bottom") list.bottom()
      else if (id === "list.halfPageDown") list.move(Math.max(1, Math.floor(page / 2)))
      else if (id === "list.halfPageUp") list.move(-Math.max(1, Math.floor(page / 2)))
      else return false
      return true
    },
  }
  return list
}

export const LIST_IDS = [
  "list.down",
  "list.up",
  "list.top",
  "list.bottom",
  "list.halfPageDown",
  "list.halfPageUp",
] as const
