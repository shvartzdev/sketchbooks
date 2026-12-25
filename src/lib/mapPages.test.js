import test from 'node:test'
import assert from 'node:assert/strict'
import { loadMapRoute, mapIntersectsPage, mapItemFrame, mapPageError, newMapPage, zoomForWidth } from './mapPages.js'

test('a saved map keeps its geographic scale when its page is resized', () => {
  const map = { ...newMapPage(), zoom: 5, width: 400 }
  assert.equal(zoomForWidth(map, 800), 6)
  assert.equal(zoomForWidth(map, 200), 4)
  assert.equal(zoomForWidth(map, 1000000000), 19)
})

test('invalid map data and unavailable routes are reported', () => {
  assert.equal(mapPageError(newMapPage()), '')
  assert.ok(mapPageError({ ...newMapPage(), width: 0 }))
  assert.ok(mapPageError({ ...newMapPage(), center: [Infinity, 0] }))
  assert.ok(mapPageError({ ...newMapPage(), routeId: 'unknown' }))
})

test('one frame is clipped consistently across both pages of a spread', () => {
  const left = { side: 0, frame: { x: 0.25, y: 0.1, w: 0.5, h: 0.8 } }
  const right = { ...left, side: 1 }
  assert.deepEqual(mapItemFrame(left), { x: 0.5, y: 0.1, w: 1, h: 0.8 })
  assert.deepEqual(mapItemFrame(right), { x: -0.5, y: 0.1, w: 1, h: 0.8 })
  assert.equal(mapIntersectsPage(left), true)
  assert.equal(mapIntersectsPage(right), true)
  assert.equal(mapIntersectsPage({ ...right, frame: { ...right.frame, x: 0, w: 0.4 } }), false)
})

test('route loading reports failures and filters stops without coordinates', async () => {
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404 })
    await assert.rejects(loadMapRoute('moscow-vladivostok', '/'), /404/)
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => [{ lat: 1, lon: 2, name: 'A' }, { lat: null, lon: 3 }],
    })
    assert.deepEqual(await loadMapRoute('moscow-vladivostok', '/'), [{ lat: 1, lon: 2, name: 'A' }])
    await assert.rejects(loadMapRoute('unknown', '/'), /недоступен/)
  } finally {
    globalThis.fetch = originalFetch
  }
})
