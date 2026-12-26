import { zoomForWidth } from './mapPages.js'

const stages = new WeakMap()

function mapGroup(entry) {
  const group = entry.element.closest('[data-map-group]')?.dataset.mapGroup
  return group ? `group:${group}` : `page:${entry.element.closest('[data-page-id]')?.dataset.pageId}`
}

function mapAtPoint(entries, event) {
  if (event.target.closest?.('[data-no-drag], button, a')) return null
  return [...entries].reverse().find((entry) => {
    const leaf = entry.element.closest('.leaf')
    const face = entry.element.closest('.face')
    if (!leaf || !face ||
        !((leaf.classList.contains('leaf-current-left') && face.classList.contains('face-back')) ||
          (leaf.classList.contains('leaf-current-right') && face.classList.contains('face-front')))) return false
    const bounds = entry.element.getBoundingClientRect()
    const page = face.getBoundingClientRect()
    return event.clientX >= Math.max(bounds.left, page.left) &&
      event.clientX <= Math.min(bounds.right, page.right) &&
      event.clientY >= Math.max(bounds.top, page.top) &&
      event.clientY <= Math.min(bounds.bottom, page.bottom)
  }) || null
}

function syncMaps(entries, source) {
  const group = mapGroup(source)
  const width = source.map.getSize().x
  if (!width) return
  for (const entry of entries) {
    if (entry === source || mapGroup(entry) !== group) continue
    const otherWidth = entry.map.getSize().x
    if (!otherWidth) continue
    const zoom = Math.max(0, Math.min(19, source.map.getZoom() + Math.log2(otherWidth / width)))
    entry.map.setView(source.map.getCenter(), zoom, { animate: false })
  }
}

function createStageInteractions(stage) {
  const entries = new Set()
  let gesture = null
  let suppressClick = false
  let clickTimer
  let wheelFrame
  let wheelDelta = 0
  let wheelEntry = null
  let wheelPoint
  let wheelGroup = null
  let wheelDirection = 0
  let wheelTime = 0
  let wheelBudget = 0.125

  const cancelWheel = () => {
    if (wheelFrame !== undefined) cancelAnimationFrame(wheelFrame)
    wheelFrame = undefined
    wheelDelta = 0
    wheelEntry = null
    wheelGroup = null
    wheelDirection = 0
    wheelTime = 0
    wheelBudget = 0.125
  }
  const pointerDown = (event) => {
    if (event.pointerType === 'touch' || (event.button !== undefined && event.button !== 0)) return
    const entry = mapAtPoint(entries, event)
    if (!entry) return
    gesture = { entry, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, remainderX: 0, remainderY: 0 }
    clearTimeout(clickTimer)
    suppressClick = false
    stage.setPointerCapture(event.pointerId)
    event.stopPropagation()
  }
  const pointerMove = (event) => {
    if (!gesture || event.pointerId !== gesture.id) return
    const dx = event.clientX - gesture.x
    const dy = event.clientY - gesture.y
    if (!gesture.moved && Math.hypot(dx, dy) < 3) {
      event.stopPropagation()
      return
    }
    gesture.moved = true
    gesture.x = event.clientX
    gesture.y = event.clientY
    const bounds = gesture.entry.element.getBoundingClientRect()
    const size = gesture.entry.map.getSize()
    if (bounds.width && bounds.height && size.x && size.y) {
      gesture.remainderX -= dx * size.x / bounds.width
      gesture.remainderY -= dy * size.y / bounds.height
      const offsetX = Math.round(gesture.remainderX)
      const offsetY = Math.round(gesture.remainderY)
      gesture.remainderX -= offsetX
      gesture.remainderY -= offsetY
      if (offsetX || offsetY) {
        gesture.entry.map.panBy([offsetX, offsetY], { animate: false })
        syncMaps(entries, gesture.entry)
      }
    }
    event.preventDefault()
    event.stopPropagation()
  }
  const pointerEnd = (event) => {
    if (!gesture || event.pointerId !== gesture.id) return
    suppressClick = event.type === 'pointerup' && gesture.moved
    clearTimeout(clickTimer)
    if (suppressClick) clickTimer = setTimeout(() => { suppressClick = false }, 250)
    gesture = null
    event.stopPropagation()
  }
  const click = (event) => {
    if (!suppressClick) return
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }
  const wheel = (event) => {
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) return
    const entry = mapAtPoint(entries, event)
    if (!entry) return
    const group = mapGroup(entry)
    if (wheelGroup && wheelGroup !== group) cancelWheel()
    const bounds = entry.element.getBoundingClientRect()
    const size = entry.map.getSize()
    if (!bounds.width || !bounds.height || !size.x || !size.y) return
    const delta = entry.getWheelDelta(event)
    if (!delta) return
    const direction = Math.sign(delta)
    if (wheelGroup !== group || wheelDirection !== direction) {
      wheelBudget = 0.125
    } else {
      // Limit sustained trackpad gestures, not just individual wheel events.
      wheelBudget = Math.min(0.125, wheelBudget + Math.max(0, event.timeStamp - wheelTime) * 0.00075)
    }
    wheelGroup = group
    wheelDirection = direction
    wheelTime = event.timeStamp
    wheelEntry = entry
    wheelPoint = [
      (event.clientX - bounds.left) * size.x / bounds.width,
      (event.clientY - bounds.top) * size.y / bounds.height,
    ]
    const step = Math.min(Math.abs(delta) / (entry.map.options.wheelPxPerZoomLevel * 4), wheelBudget)
    wheelBudget -= step
    wheelDelta += direction * step
    if (wheelFrame === undefined && wheelDelta) {
      wheelFrame = requestAnimationFrame(() => {
        if (wheelEntry && wheelDelta) {
          const zoom = Math.max(0, Math.min(19, wheelEntry.map.getZoom() + wheelDelta))
          const anchor = wheelEntry.map.containerPointToLatLng(wheelPoint)
          wheelEntry.map.setZoomAround(anchor, zoom, { animate: false })
          syncMaps(entries, wheelEntry)
        }
        wheelFrame = undefined
        wheelDelta = 0
        wheelEntry = null
      })
    }
    event.preventDefault()
    event.stopPropagation()
  }
  stage.addEventListener('pointerdown', pointerDown, true)
  stage.addEventListener('pointermove', pointerMove, true)
  stage.addEventListener('pointerup', pointerEnd, true)
  stage.addEventListener('pointercancel', pointerEnd, true)
  stage.addEventListener('click', click, true)
  stage.addEventListener('wheel', wheel, { capture: true, passive: false })
  return {
    entries,
    remove(entry) {
      if (gesture?.entry === entry) gesture = null
      if (wheelEntry === entry) cancelWheel()
      entries.delete(entry)
    },
    reset() {
      cancelWheel()
      clearTimeout(clickTimer)
      gesture = null
      suppressClick = false
      for (const entry of entries) {
        const width = entry.map.getSize().x
        if (width) entry.map.setView(entry.getConfig().center, zoomForWidth(entry.getConfig(), width), { animate: false })
      }
    },
    destroy() {
      cancelWheel()
      clearTimeout(clickTimer)
      stage.removeEventListener('pointerdown', pointerDown, true)
      stage.removeEventListener('pointermove', pointerMove, true)
      stage.removeEventListener('pointerup', pointerEnd, true)
      stage.removeEventListener('pointercancel', pointerEnd, true)
      stage.removeEventListener('click', click, true)
      stage.removeEventListener('wheel', wheel, true)
    },
  }
}

export function registerBookMap(stage, entry) {
  let interactions = stages.get(stage)
  if (!interactions) {
    interactions = createStageInteractions(stage)
    stages.set(stage, interactions)
  }
  interactions.entries.add(entry)
  return () => {
    interactions.remove(entry)
    if (!interactions.entries.size) {
      interactions.destroy()
      stages.delete(stage)
    }
  }
}

export function resetBookMaps(stage) {
  stages.get(stage)?.reset()
}
