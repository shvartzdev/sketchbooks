import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_ROUTE_ID, locationUsedInRoutes, routeStops, routesFromLegacy, routeUsedOnPages, validateRoutes } from './routes.js'

test('legacy route keeps stop details and follows the edited order of shared locations', () => {
  const data = routesFromLegacy([
    { name: 'A', lat: 1, lon: 2, arr: '01:00' },
    { name: 'B', lat: 3, lon: 4, arr: '02:00' },
  ])
  data.routes[0].points.reverse()
  data.locations[1].name = 'B updated'
  assert.deepEqual(routeStops(validateRoutes(data), DEFAULT_ROUTE_ID).map((stop) => [stop.id, stop.n, stop.name, stop.arr]), [
    ['transsib-2', 1, 'B updated', '02:00'],
    ['transsib-1', 2, 'A', '01:00'],
  ])
})

test('route validation rejects missing locations and repeated waypoint IDs', () => {
  const data = routesFromLegacy([{ name: 'A', lat: 1, lon: 2 }])
  assert.throws(() => validateRoutes({ ...data, routes: [{ ...data.routes[0], points: [] }] }), /хотя бы одна точка/)
  data.routes[0].points.push({ ...data.routes[0].points[0] })
  assert.throws(() => validateRoutes(data), /повторяющаяся/)
  data.routes[0].points[1] = { id: 'another', locationId: 'missing' }
  assert.throws(() => validateRoutes(data), /отсутствующая/)
})

test('both legacy and spread maps prevent deletion of a route in use', () => {
  assert.equal(routeUsedOnPages([{ map: { routeId: 'a' } }], 'a'), true)
  assert.equal(routeUsedOnPages([{ items: [{ kind: 'map', map: { routeId: 'a' } }] }], 'a'), true)
  assert.equal(routeUsedOnPages([{ items: [{ kind: 'map', map: { routeId: 'b' } }] }], 'a'), false)
})

test('a location used by any route cannot be removed from the shared catalog', () => {
  const data = routesFromLegacy([{ name: 'A', lat: 1, lon: 2 }])
  assert.equal(locationUsedInRoutes(data, 'transsib-1'), true)
  assert.equal(locationUsedInRoutes(data, 'unused'), false)
})
