import test from 'node:test'
import assert from 'node:assert/strict'
import { registerBookMap, resetBookMaps } from './bookMapInteractions.js'

globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 0)
globalThis.cancelAnimationFrame = (id) => clearTimeout(id)

function stageFixture() {
  const listeners = new Map()
  return {
    addEventListener(type, handler) { listeners.set(type, handler) },
    removeEventListener(type) { listeners.delete(type) },
    setPointerCapture() {},
    fire(type, values = {}) {
      const event = {
        type,
        target: { closest: () => null },
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        clientX: 250,
        clientY: 200,
        deltaX: 0,
        deltaY: 0,
        timeStamp: 0,
        prevented: false,
        stopped: false,
        preventDefault() { this.prevented = true },
        stopPropagation() { this.stopped = true },
        ...values,
      }
      listeners.get(type)?.(event)
      return event
    },
  }
}

function mapFixture(side, group = 'route') {
  const classList = (...names) => ({ contains: (name) => names.includes(name) })
  const leaf = { classList: classList(`leaf-current-${side}`) }
  const face = {
    classList: classList(side === 'left' ? 'face-back' : 'face-front'),
    getBoundingClientRect: () => ({ left: side === 'left' ? 0 : 500, right: side === 'left' ? 500 : 1000, top: 0, bottom: 400 }),
  }
  const element = {
    closest(selector) {
      return selector === '.leaf' ? leaf : selector === '.face' ? face
        : selector === '[data-map-group]' ? { dataset: { mapGroup: group } } : null
    },
    getBoundingClientRect: () => ({ left: 0, right: 1000, top: 0, bottom: 400, width: 1000, height: 400 }),
  }
  const map = {
    center: { lat: 55, lng: 85 },
    zoom: 4,
    options: { wheelPxPerZoomLevel: 60 },
    getSize: () => ({ x: 1000, y: 400 }),
    getCenter() { return this.center },
    getZoom() { return this.zoom },
    panBy([x, y]) { this.center = { lat: this.center.lat + y, lng: this.center.lng + x } },
    setView(center, zoom) {
      this.center = Array.isArray(center) ? { lat: center[0], lng: center[1] } : { ...center }
      this.zoom = zoom
    },
    containerPointToLatLng(point) { return point },
    setZoomAround(point, zoom) { this.anchor = point; this.zoom = zoom },
  }
  return {
    element,
    map,
    getConfig: () => ({ center: [55, 85], zoom: 4, width: 1000 }),
    getWheelDelta: (event) => -event.deltaY,
  }
}

test('dragging a map moves both halves without initiating a page click', () => {
  const stage = stageFixture()
  const left = mapFixture('left')
  const right = mapFixture('right')
  const other = mapFixture('right', 'another-route')
  const removeLeft = registerBookMap(stage, left)
  const removeRight = registerBookMap(stage, right)
  const removeOther = registerBookMap(stage, other)

  assert.equal(stage.fire('pointerdown').stopped, true)
  stage.fire('pointermove', { clientX: 270, clientY: 210 })
  stage.fire('pointerup', { clientX: 270, clientY: 210 })
  assert.deepEqual(left.map.center, { lat: 45, lng: 65 })
  assert.deepEqual(right.map.center, left.map.center)
  assert.deepEqual(other.map.center, { lat: 55, lng: 85 })
  assert.equal(stage.fire('click').prevented, true)
  stage.fire('pointerdown')
  stage.fire('pointerup')
  assert.equal(stage.fire('click').prevented, false)
  assert.equal(stage.fire('pointerdown', { clientX: 1100 }).stopped, false)

  removeLeft()
  removeRight()
  removeOther()
})

test('trackpad zoom responds on the next frame and limits sustained movement', async () => {
  const stage = stageFixture()
  const left = mapFixture('left')
  const right = mapFixture('right')
  const removeLeft = registerBookMap(stage, left)
  const removeRight = registerBookMap(stage, right)

  assert.equal(stage.fire('wheel', { deltaX: 120 }).prevented, false)
  assert.equal(stage.fire('wheel', { deltaY: -120, clientX: 750 }).prevented, true)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(right.map.zoom > 4 && right.map.zoom <= 4.125)
  assert.equal(left.map.zoom, right.map.zoom)
  assert.deepEqual(right.map.anchor, [750, 200])

  for (let i = 1; i <= 60; i++) {
    stage.fire('wheel', { deltaY: -120, clientX: 750, timeStamp: i * 16 })
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  assert.ok(right.map.zoom - 4 < 0.875)
  assert.equal(left.map.zoom, right.map.zoom)

  const beforeReverse = right.map.zoom
  stage.fire('wheel', { deltaY: 120, clientX: 750, timeStamp: 970 })
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.ok(beforeReverse - right.map.zoom > 0 && beforeReverse - right.map.zoom <= 0.125)

  resetBookMaps(stage)
  assert.equal(left.map.zoom, 4)
  assert.equal(right.map.zoom, 4)
  assert.deepEqual(right.map.center, { lat: 55, lng: 85 })
  stage.fire('wheel', { deltaY: -120, clientX: 750 })
  resetBookMaps(stage)
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(right.map.zoom, 4)
  removeLeft()
  removeRight()
})
