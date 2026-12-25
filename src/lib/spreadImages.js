import { getCrop, imageAspect } from './crop.js'
import { normalizeAngle, toLocalDelta, toPageDelta } from './geometry.js'

// Coordinates are in page-width units horizontally and page-height units vertically.
export function imageBounds(item, pageAspect) {
  const angle = normalizeAngle(item.rot || 0) * Math.PI / 180
  const cos = Math.abs(Math.cos(angle))
  const sin = Math.abs(Math.sin(angle))
  const width = item.w * cos + item.h / pageAspect * sin
  const height = item.h * cos + item.w * pageAspect * sin
  return {
    x: item.x + (item.w - width) / 2,
    y: item.y + (item.h - height) / 2,
    w: width,
    h: height,
  }
}

function pageOverlap(item, side, pageAspect) {
  const center = { x: item.x + item.w / 2, y: item.y + item.h / 2 }
  let clipped = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
    const point = toPageDelta(x * item.w / 2, y * item.h / 2, item.rot, pageAspect)
    return { x: center.x + point.dx, y: center.y + point.dy }
  })
  for (const [axis, boundary, direction] of [['x', side, 1], ['x', side + 1, -1], ['y', 0, 1], ['y', 1, -1]]) {
    const input = clipped
    clipped = []
    for (let i = 0; i < input.length; i++) {
      const from = input[i]
      const to = input[(i + 1) % input.length]
      const insideFrom = direction * (from[axis] - boundary) >= 0
      const insideTo = direction * (to[axis] - boundary) >= 0
      if (insideFrom) clipped.push(from)
      if (insideFrom !== insideTo) {
        const t = (boundary - from[axis]) / (to[axis] - from[axis])
        clipped.push({ x: from.x + t * (to.x - from.x), y: from.y + t * (to.y - from.y) })
      }
    }
  }
  return Math.abs(clipped.reduce((sum, point, index) => {
    const next = clipped[(index + 1) % clipped.length]
    return sum + point.x * next.y - next.x * point.y
  }, 0)) / 2
}

export function overlapsPage(item, side, pageAspect) {
  return pageOverlap(item, side, pageAspect) > 1e-10
}

export function snapSide(item, pageAspect, availableSides) {
  const area = item.w * item.h
  if (!area) return null
  for (const side of availableSides) {
    if (pageOverlap(item, side, pageAspect) / area >= 0.7 - 1e-10) return side
  }
  return null
}

export function fillPage(item, pageAspect) {
  const angle = normalizeAngle(item.rot || 0)
  const radians = angle * Math.PI / 180
  const cos = Math.abs(Math.cos(radians))
  const sin = Math.abs(Math.sin(radians))
  const w = cos + sin / pageAspect
  const h = cos + sin * pageAspect
  const frame = { ...item, x: (1 - w) / 2, y: (1 - h) / 2, w, h, rot: angle }
  const old = getCrop(item)
  const ratio = imageAspect(item)
  const cropRatio = (w * pageAspect) / (h * ratio)
  const cropW = Math.min(old.w, old.h * cropRatio)
  const cropH = cropW / cropRatio
  const cx = old.x + old.w / 2
  const cy = old.y + old.h / 2
  return {
    ...frame,
    crop: {
      x: Math.max(0, Math.min(1 - cropW, cx - cropW / 2)),
      y: Math.max(0, Math.min(1 - cropH, cy - cropH / 2)),
      w: cropW,
      h: cropH,
    },
  }
}

export function scaleImage(item, factor) {
  const scale = Math.max(0.05 / item.w, 0.05 / item.h, factor)
  const w = item.w * scale
  const h = item.h * scale
  return { ...item, x: item.x + (item.w - w) / 2, y: item.y + (item.h - h) / 2, w, h }
}

export function showFullImage(item, pageAspect) {
  const crop = getCrop(item)
  const fallback = item.w * pageAspect / item.h * crop.h / crop.w
  const ratio = imageAspect(item, fallback) / pageAspect
  const w = Math.min(item.w, item.h * ratio)
  const h = w / ratio
  return { ...item, x: item.x + (item.w - w) / 2, y: item.y + (item.h - h) / 2,
    w, h, crop: { x: 0, y: 0, w: 1, h: 1 } }
}

export function resizeImage(item, corner, dx, dy, pageAspect) {
  const local = toLocalDelta(dx, dy, item.rot, pageAspect)
  const east = corner.includes('e')
  const south = corner.includes('s')
  const dw = (east ? 1 : -1) * local.dx
  const dh = (south ? 1 : -1) * local.dy
  const factor = Math.abs(dw / item.w) >= Math.abs(dh / item.h)
    ? 1 + dw / item.w
    : 1 + dh / item.h
  const scaled = scaleImage(item, factor)
  const offset = toPageDelta(
    (east ? 1 : -1) * (scaled.w - item.w) / 2,
    (south ? 1 : -1) * (scaled.h - item.h) / 2,
    item.rot,
    pageAspect,
  )
  return { ...scaled, x: scaled.x + offset.dx, y: scaled.y + offset.dy }
}

export function snapPreview(item, pageAspect, availableSides) {
  const side = snapSide(item, pageAspect, availableSides)
  return side === null ? null : { side, image: fillPage(item, pageAspect) }
}

export function spreadImageItems(previous, image, side, targetSide, remove, replaceOriginal, front = false) {
  const items = [...(previous || [])]
  const index = items.findIndex((item) =>
    item.spreadDraft?.id === image.id || (replaceOriginal && item.id === image.id))
  let next = null
  if (!remove && targetSide === null) {
    next = { ...image, x: image.x - side, spreadDraft: { id: image.id, side } }
  } else if (!remove && targetSide === side) {
    const { spreadDraft, ...placed } = image
    next = placed
  }
  if (index >= 0 && next && front) {
    items.splice(index, 1)
    items.push(next)
  } else if (index >= 0 && next) items[index] = next
  else if (index >= 0) items.splice(index, 1)
  else if (next) items.push(next)
  return items
}
