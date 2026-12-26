export const DEFAULT_ROUTE_ID = 'moscow-vladivostok'

export function routesFromLegacy(stops) {
  if (!Array.isArray(stops)) throw new Error('Некорректные данные маршрута Москва — Владивосток.')
  const locations = []
  const points = []
  stops.forEach((stop, index) => {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) return
    const id = `transsib-${index + 1}`
    locations.push({ id, name: stop.name, lat: stop.lat, lon: stop.lon })
    const { lat, lon, name, n, ...details } = stop
    points.push({ id, locationId: id, ...details })
  })
  if (!points.length) throw new Error('В маршруте Москва — Владивосток нет точек.')
  return { version: 1, locations, routes: [{ id: DEFAULT_ROUTE_ID, title: 'Москва — Владивосток', points }] }
}

export function validateRoutes(data) {
  if (data?.version !== 1 || !Array.isArray(data.locations) || !Array.isArray(data.routes)) {
    throw new Error('Некорректные данные маршрутов.')
  }
  const locations = new Set()
  for (const location of data.locations) {
    if (!location || typeof location.id !== 'string' || !location.id ||
        locations.has(location.id) || typeof location.name !== 'string' || !location.name.trim() ||
        !Number.isFinite(location.lat) || Math.abs(location.lat) > 85.051129 ||
        !Number.isFinite(location.lon) || Math.abs(location.lon) > 180) {
      throw new Error('Некорректная или повторяющаяся локация.')
    }
    locations.add(location.id)
  }
  const routes = new Set()
  for (const route of data.routes) {
    if (!route || typeof route.id !== 'string' || !route.id || routes.has(route.id) ||
        typeof route.title !== 'string' || !route.title.trim() || !Array.isArray(route.points)) {
      throw new Error('Некорректный или повторяющийся маршрут.')
    }
    if (!route.points.length) throw new Error(`В маршруте «${route.title}» должна быть хотя бы одна точка.`)
    routes.add(route.id)
    const points = new Set()
    for (const point of route.points) {
      if (!point || typeof point.id !== 'string' || !point.id || points.has(point.id) ||
          !locations.has(point.locationId)) {
        throw new Error('В маршруте есть повторяющаяся или отсутствующая точка.')
      }
      points.add(point.id)
    }
  }
  return data
}

export function routeStops(data, routeId) {
  const route = data.routes.find((entry) => entry.id === routeId)
  if (!route) throw new Error('Маршрут недоступен.')
  const locations = new Map(data.locations.map((location) => [location.id, location]))
  return route.points.map((point, index) => {
    const location = locations.get(point.locationId)
    if (!location) throw new Error('Локация маршрута не найдена.')
    return { ...point, name: location.name, lat: location.lat, lon: location.lon, n: index + 1 }
  })
}

export function routeUsedOnPages(pages, routeId) {
  return pages.some((page) => page.map?.routeId === routeId ||
    (page.items || []).some((item) => item.kind === 'map' && item.map?.routeId === routeId))
}

export function locationUsedInRoutes(data, locationId) {
  return data.routes.some((route) => route.points.some((point) => point.locationId === locationId))
}
