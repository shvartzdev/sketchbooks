import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_ROUTE_ID, routeStopDetails, routeStopRadius, routeStops, routesFromLegacy, routeUsedOnPages, validateRoutes } from './routes.js'

test('only stops longer than 30 minutes have larger markers', () => {
  assert.equal(routeStopRadius({ stay: '⏱ 30 мин' }), 3)
  assert.equal(routeStopRadius({ stay: '⏱ 31 мин' }), 4.5)
  assert.equal(routeStopRadius({ stay: '—' }), 3)
  assert.equal(routeStopRadius({}), 3)
})

test('route stop details include the known notes without attaching them to other routes', () => {
  assert.deepEqual(routeStopDetails(DEFAULT_ROUTE_ID, { name: 'Байкальск', arr: '01:26', stay: '⏱ 2 мин' }), {
    name: 'Байкальск',
    arrival: '01:26',
    stay: '2 мин',
    shot: 'Берег Южного Байкала.',
    info: 'Город у подножия Хамар-Дабана.',
  })
  assert.deepEqual(routeStopDetails('other-route', { name: 'Байкальск' }), {
    name: 'Байкальск', arrival: '—', stay: '—', shot: undefined, info: undefined,
  })
  assert.deepEqual(routeStopDetails(DEFAULT_ROUTE_ID, { name: 'Каргат', arr: '', stay: '' }), {
    name: 'Каргат', arrival: '—', stay: '—', shot: undefined, info: undefined,
  })
})

test('train data has consistent stop durations and matches the legacy fallback', () => {
  const data = JSON.parse(readFileSync(new URL('../../public/data/routes.json', import.meta.url)))
  const legacy = JSON.parse(readFileSync(new URL('../../public/route-stops.json', import.meta.url)))
  const stops = routeStops(validateRoutes(data), DEFAULT_ROUTE_ID)
  assert.equal(stops.length, 138)
  assert.deepEqual(routeStops(validateRoutes(routesFromLegacy(legacy)), DEFAULT_ROUTE_ID), stops)
  const time = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
  for (const stop of stops.slice(1, -1)) {
    const duration = Number(stop.stay.match(/\d+/)?.[0])
    assert.equal((time(stop.dep) - time(stop.arr) + 1440) % 1440, duration, stop.name)
  }
  for (const [name, arrival, duration, departure] of [
    ['Галич', '09:45', '⏱ 40 мин', '10:25'],
    ['Новосибирск-главный', '11:54', '⏱ 65 мин', '12:59'],
    ['Кислый Ключ', '07:38', '⏱ 4 мин', '07:42'],
    ['Хабаровск-1', '15:50', '⏱ 70 мин', '17:00'],
  ]) {
    const stop = stops.find((item) => item.name === name)
    assert.deepEqual([stop.arr, stop.stay, stop.dep], [arrival, duration, departure], name)
  }
  assert.equal(stops.at(-1).arr, '06:17')
  assert.equal(stops.at(-1).elapsed, '166 ч 17 мин')
})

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

test('legacy route keeps existing stop IDs when the missing station is added', () => {
  const data = routesFromLegacy([
    { name: 'A', lat: 1, lon: 2 },
    { name: 'Кислый Ключ', lat: 3, lon: 4 },
    { name: 'B', lat: 5, lon: 6 },
  ])
  assert.deepEqual(routeStops(data, DEFAULT_ROUTE_ID).map((stop) => stop.id),
    ['transsib-1', 'transsib-kisly-klyuch', 'transsib-2'])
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
