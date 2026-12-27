import test from 'node:test'
import assert from 'node:assert/strict'
import { loadMapRoute, mapIntersectsPage, mapItemFrame, mapPageError, mapStopIndex, newMapPage, zoomForWidth } from './mapPages.js'

test('a saved map keeps its geographic scale when its page is resized', () => {
  const map = { ...newMapPage(), zoom: 5, width: 400 }
  assert.equal(zoomForWidth(map, 800), 6)
  assert.equal(zoomForWidth(map, 200), 4)
  assert.equal(zoomForWidth(map, 1000000000), 19)
})

test('invalid map data is reported while route availability is loaded dynamically', () => {
  assert.equal(mapPageError(newMapPage()), '')
  assert.ok(mapPageError({ ...newMapPage(), width: 0 }))
  assert.ok(mapPageError({ ...newMapPage(), center: [Infinity, 0] }))
  assert.ok(mapPageError({ ...newMapPage(), routeId: '' }))
  assert.equal(mapPageError({ ...newMapPage(), routeId: 'unknown' }), '')
  assert.ok(mapPageError({ ...newMapPage(), stopId: '' }))
})

test('existing map stops survive an inserted station and new selections use stable IDs', () => {
  const stops = [
    { id: 'transsib-1' },
    { id: 'transsib-kisly-klyuch' },
    { id: 'transsib-2' },
  ]
  const map = { ...newMapPage(), routeId: 'moscow-vladivostok', stop: 1 }
  assert.equal(mapStopIndex(map, stops), 2)
  assert.equal(mapStopIndex({ ...map, stopId: 'transsib-kisly-klyuch' }, stops), 1)
  assert.equal(mapStopIndex({ ...map, stopId: 'missing' }, stops), -1)
  assert.equal(mapStopIndex({ ...map, routeId: 'other' }, stops), 1)
  assert.equal(mapStopIndex(map, [{ id: 'transsib-1' }, { id: 'transsib-2' }]), 1)
  assert.equal(mapStopIndex(map, [{ id: 'transsib-1' }, { id: 'transsib-kisly-klyuch' }, { id: 'custom' }]), 2)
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

test('route loading reads ordered points and reports missing routes', async () => {
  const originalFetch = globalThis.fetch
  const routes = {
    version: 1,
    routes: [{ id: 'moscow-vladivostok', title: 'Route', locations: [
      { id: 'point-a', name: 'A', lat: 1, lon: 2 },
    ] }],
  }
  try {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => routes,
    })

    assert.deepEqual(
      await loadMapRoute('moscow-vladivostok', '/', { editor: false }),
      [{ id: 'point-a', name: 'A', lat: 1, lon: 2, n: 1 }],
    )
    await assert.rejects(loadMapRoute('unknown', '/', { editor: false }), /недоступен/)
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        version: 1,
        routes: [{ id: 'empty', title: 'Empty', locations: [] }],
      }),
    })
    assert.deepEqual(await loadMapRoute('empty', '/', { editor: false }), [])
    globalThis.fetch = async (url) => url === '/data/routes.json'
      ? { ok: false, status: 404 }
      : { ok: true, status: 200, json: async () => [{ name: 'Legacy', lat: 3, lon: 4 }] }
    assert.equal(
      (await loadMapRoute('moscow-vladivostok', '/', { editor: false }))[0].name,
      'Legacy',
    )
    globalThis.fetch = async (url) => url === '/data/routes.json'
      ? { ok: true, status: 200, headers: { get: () => 'text/html' } }
      : { ok: true, status: 200, json: async () => [{ name: 'Legacy HTML fallback', lat: 5, lon: 6 }] }
    assert.equal(
      (await loadMapRoute('moscow-vladivostok', '/', { editor: false }))[0].name,
      'Legacy HTML fallback',
    )
    globalThis.fetch = async () => ({ ok: false, status: 404 })
    await assert.rejects(loadMapRoute('moscow-vladivostok', '/', { editor: false }), /404/)
  } finally {
    globalThis.fetch = originalFetch
  }
})
