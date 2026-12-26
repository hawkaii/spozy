import { expect, test } from "bun:test"
import { overlaps, takePictures } from "../../src/views/pictures"

const place = "\x1b_Ga=p,i=7,p=9,c=8,r=4,q=2\x1b\\"

test("a picture command is taken out of its row, with its position", () => {
  const { text, pictures } = takePictures(`│ \x1b[31m${place}\x1b[39m        song`, 5, 20, 0)
  expect(text).toBe("│ \x1b[31m\x1b[39m        song")
  expect(pictures).toEqual([{ key: "7,p=9", seq: place, layer: 0, x: 7, y: 20, width: 8, height: 4 }])
})

test("the wrapped form used inside tmux is taken out whole", () => {
  const wrapped = `\x1bPtmux;${place.replaceAll("\x1b", "\x1b\x1b")}\x1b\\`
  const { text, pictures } = takePictures(`ab${wrapped}cd`, 1, 1, 0)
  expect(text).toBe("abcd")
  expect(pictures[0]).toMatchObject({ key: "7,p=9", seq: wrapped, x: 3 })
})

test("touching edges do not count as covering", () => {
  const art = { x: 3, y: 10, width: 8, height: 4 }
  expect(overlaps(art, { x: 11, y: 10, width: 5, height: 4 })).toBe(false)
  expect(overlaps(art, { x: 3, y: 6, width: 8, height: 4 })).toBe(false)
  expect(overlaps(art, { x: 10, y: 13, width: 5, height: 4 })).toBe(true)
})
