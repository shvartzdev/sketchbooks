import test from 'node:test'
import assert from 'node:assert/strict'
import { fillPage, imageBounds, overlapsPage, resizeImage, scaleImage, showFullImage, snapPreview, snapSide, spreadImageItems } from './spreadImages.js'
import { toLocalDelta, toPageDelta } from './geometry.js'

test('snaps only when at least 70 percent overlaps an actual page', () => {
  const image = { x: 0.31, y: 0.1, w: 1, h: 0.8, rot: 0 }
  assert.equal(snapSide(image, 0.75, [0, 1]), null)
  assert.equal(snapSide({ ...image, x: 0.3 }, 0.75, [0, 1]), 0)
  assert.equal(snapSide({ ...image, x: 0.7 }, 0.75, [0, 1]), 1)
  assert.equal(snapSide({ ...image, x: 0.7 }, 0.75, [0]), null)
  assert.equal(snapSide({ ...image, x: 1, y: 0.5 }, 0.75, [0, 1]), null)
})

test('resizing keeps the crop and proportions and anchors the opposite corner', () => {
  for (const rot of [0, 90, 225]) {
    const item = { x: 0.6, y: 0.2, w: 0.8, h: 0.5, rot, crop: { x: 0.2, y: 0.1, w: 0.6, h: 0.7 } }
    const resized = resizeImage(item, 'se', 0.2, 0.1, 0.75)
    assert.ok(Math.abs(resized.w / resized.h - item.w / item.h) < 1e-10)
    assert.deepEqual(resized.crop, item.crop)
    const corner = (image) => {
      const offset = toPageDelta(-image.w / 2, -image.h / 2, image.rot, 0.75)
      return { x: image.x + image.w / 2 + offset.dx, y: image.y + image.h / 2 + offset.dy }
    }
    assert.ok(Math.abs(corner(item).x - corner(resized).x) < 1e-10)
    assert.ok(Math.abs(corner(item).y - corner(resized).y) < 1e-10)
    assert.deepEqual(scaleImage(item, 1.15).crop, item.crop)
  }
})

test('preview uses the same fitted image as final placement and disappears outside the threshold', () => {
  const item = { x: 0.7, y: 0.2, w: 1, h: 0.8, rot: 0, iw: 1200, ih: 800 }
  assert.equal(snapPreview({ ...item, x: 0.69 }, 0.75, [0, 1]), null)
  assert.deepEqual(snapPreview(item, 0.75, [0, 1]), { side: 1, image: fillPage(item, 0.75) })
})

test('rotated overlap uses the image itself rather than its bounding box', () => {
  const diamond = { x: 0.25, y: 0.25, w: 0.5, h: 0.5, rot: 45 }
  assert.equal(snapSide(diamond, 1, [0]), 0)
  assert.equal(snapSide({ ...diamond, x: 0.65 }, 1, [0]), 0)
  assert.equal(snapSide({ ...diamond, x: 0.7 }, 1, [0]), null)
})

test('a stretched image overlaps the adjacent page only when it crosses the gutter', () => {
  const image = { x: 0.1, y: 0.2, w: 0.9, h: 0.5, rot: 0 }
  assert.equal(overlapsPage(image, 1, 0.75), false)
  assert.equal(overlapsPage({ ...image, w: 1.1 }, 1, 0.75), true)
  assert.equal(overlapsPage({ ...image, x: -0.5 }, 1, 0.75), false)
  assert.equal(overlapsPage({ ...image, x: 0.8, y: 1.1 }, 1, 0.75), false)
  assert.equal(overlapsPage({ x: 0.88, y: -0.24, w: 0.2, h: 0.2, rot: 45 }, 1, 1), false)
})

test('filling preserves each quarter-turn and covers a non-square page', () => {
  for (const rot of [0, 90, 180, 270]) {
    const image = fillPage({ rot, iw: 1200, ih: 800, crop: { x: 0, y: 0, w: 1, h: 1 } }, 0.75)
    const bounds = imageBounds(image, 0.75)
    assert.ok(Math.abs(bounds.x) < 1e-10 && Math.abs(bounds.y) < 1e-10)
    assert.ok(Math.abs(bounds.w - 1) < 1e-10 && Math.abs(bounds.h - 1) < 1e-10)
    assert.equal(image.rot, rot)
    assert.ok(image.crop.x >= 0 && image.crop.y >= 0)
    assert.ok(image.crop.x + image.crop.w <= 1 + 1e-10)
    assert.ok(image.crop.y + image.crop.h <= 1 + 1e-10)
  }
})

test('filling a freely rotated image still covers every page corner', () => {
  const image = fillPage({ rot: 45, iw: 1200, ih: 800, crop: { x: 0, y: 0, w: 1, h: 1 } }, 0.75)
  for (const [x, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    const point = toLocalDelta(x - 0.5, y - 0.5, image.rot, 0.75)
    assert.ok(Math.abs(point.dx) <= image.w / 2 + 1e-10)
    assert.ok(Math.abs(point.dy) <= image.h / 2 + 1e-10)
  }
})

test('editing or placing an image keeps its layer below existing text', () => {
  const image = { id: 'image', x: 0.1, y: 0, w: 0.8, h: 1 }
  const text = { id: 'text', kind: 'text', text: 'Над изображением' }
  const draft = spreadImageItems([image, text], image, 0, null, false, true)
  assert.deepEqual(draft.map((item) => item.id), ['image', 'text'])
  assert.equal(draft[0].spreadDraft.side, 0)
  const placed = spreadImageItems(draft, image, 0, 0, false, false)
  assert.deepEqual(placed.map((item) => item.id), ['image', 'text'])
  assert.equal(placed[0].spreadDraft, undefined)
  assert.deepEqual(spreadImageItems(placed, image, 0, null, true, true), [text])
})

test('stretching a placed image across pages keeps matching coordinates on both sides', () => {
  const image = { id: 'image', x: 0.1, y: 0.2, w: 1.4, h: 0.6 }
  const left = spreadImageItems([{ ...image, w: 0.6 }], image, 0, null, false, true)
  const right = spreadImageItems([], image, 1, null, false, false)
  assert.equal(left[0].x, 0.1)
  assert.ok(Math.abs(right[0].x + 0.9) < 1e-10)
  assert.equal(left[0].spreadDraft.id, right[0].spreadDraft.id)
  assert.equal(left[0].w, right[0].w)
})

test('bringing an image to the front changes layer order without moving other items', () => {
  const image = { id: 'image', x: 0.1, y: 0, w: 0.8, h: 1 }
  const text = { id: 'text', kind: 'text' }
  const other = { id: 'other', kind: 'text' }
  const result = spreadImageItems([image, text, other], image, 1, 1, false, true, true)
  assert.deepEqual(result.map((item) => item.id), ['text', 'other', 'image'])
  assert.deepEqual(result[2], image)
  assert.deepEqual(spreadImageItems([text], image, 0, 1, false, false, true), [text])
  const draft = { ...image, spreadDraft: { id: image.id, side: 0 } }
  const reordered = spreadImageItems([draft, text], image, 0, null, false, false, true)
  assert.deepEqual(reordered.map((item) => item.id), ['text', 'image'])
  assert.equal(reordered[1].spreadDraft.side, 0)
})

test('showing the full image preserves its centre and aspect without stretching', () => {
  const item = { x: 1.1, y: 0.2, w: 0.8, h: 0.6, rot: 45, iw: 1600, ih: 900,
    crop: { x: 0.2, y: 0.1, w: 0.4, h: 0.5 } }
  const result = showFullImage(item, 0.75)
  assert.deepEqual(result.crop, { x: 0, y: 0, w: 1, h: 1 })
  assert.ok(Math.abs(result.w * 0.75 / result.h - 1600 / 900) < 1e-10)
  assert.ok(Math.abs(result.x + result.w / 2 - (item.x + item.w / 2)) < 1e-10)
  assert.ok(Math.abs(result.y + result.h / 2 - (item.y + item.h / 2)) < 1e-10)
  assert.equal(result.rot, 45)
})

test('showing the full image without stored dimensions derives its original aspect from the crop', () => {
  const item = { x: 0, y: 0, w: 0.6, h: 0.8, crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.25 } }
  const result = showFullImage(item, 0.75)
  assert.ok(Math.abs(result.w * 0.75 / result.h - 0.28125) < 1e-10)
  assert.deepEqual(result.crop, { x: 0, y: 0, w: 1, h: 1 })
})
