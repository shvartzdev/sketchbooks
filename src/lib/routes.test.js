import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_ROUTE_ID, routeStops, routesFromLegacy, routeUsedOnPages, validateRoutes } from './routes.js'

test('the hardcoded route keeps stop details and follows its own location order', () => {
  const data = routesFromLegacy([
    { name: 'A', lat: 1, lon: 2, arr: '01:00' },
    { name: 'B', lat: 3, lon: 4, arr: '02:00' },
  ])
  data.routes[0].locations.reverse()
  data.routes[0].locations[0].name = 'B updated'
  assert.deepEqual(routeStops(validateRoutes(data), DEFAULT_ROUTE_ID).map((stop) => [stop.id, stop.n, stop.name, stop.arr]), [
    ['transsib-2', 1, 'B updated', '02:00'],
    ['transsib-1', 2, 'A', '01:00'],
  ])
})

test('legacy shared locations migrate into independent route-local lists', () => {
  const migrated = validateRoutes({
    version: 1,
    locations: [{ id: 'shared', name: 'Old location', lat: 1, lon: 2 }],
    routes: [
      { id: 'first', title: 'First', points: [{ id: 'first-location', locationId: 'shared', arr: '01:00' }] },
      { id: 'second', title: 'Second', points: [{ id: 'second-location', locationId: 'shared' }] },
    ],
  })
  assert.equal(Object.hasOwn(migrated, 'locations'), false)
  assert.notEqual(migrated.routes[0].locations[0], migrated.routes[1].locations[0])
  migrated.routes[0].locations[0].name = 'Changed only in first route'
  assert.equal(migrated.routes[1].locations[0].name, 'Old location')
  assert.equal(migrated.routes[0].locations[0].arr, '01:00')
})

test('routes may start empty and each route validates its own locations', () => {
  const data = routesFromLegacy([{ name: 'A', lat: 1, lon: 2 }])
  const withEmptyRoute = validateRoutes({
    ...data,
    routes: [...data.routes, { id: 'new-route', title: 'Новый маршрут', locations: [] }],
  })
  assert.deepEqual(routeStops(withEmptyRoute, 'new-route'), [])
  assert.equal(routeStops(withEmptyRoute, DEFAULT_ROUTE_ID).length, 1)
  withEmptyRoute.routes[1].locations.push({ id: 'new-location', name: 'B', lat: 3, lon: 4 })
  assert.equal(routeStops(validateRoutes(withEmptyRoute), 'new-route')[0].name, 'B')
  withEmptyRoute.routes[1].locations[0].name = ' '
  assert.throws(() => validateRoutes(withEmptyRoute), /локация/)
  withEmptyRoute.routes[1].locations[0].name = 'B'
  withEmptyRoute.routes[1].locations[0].lat = 90
  assert.throws(() => validateRoutes(withEmptyRoute), /локация/)
})

test('both legacy and spread maps prevent deletion of a route in use', () => {
  assert.equal(routeUsedOnPages([{ map: { routeId: 'a' } }], 'a'), true)
  assert.equal(routeUsedOnPages([{ items: [{ kind: 'map', map: { routeId: 'a' } }] }], 'a'), true)
  assert.equal(routeUsedOnPages([{ items: [{ kind: 'map', map: { routeId: 'b' } }] }], 'a'), false)
})
