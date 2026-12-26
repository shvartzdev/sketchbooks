export const DEFAULT_ROUTE_ID = 'moscow-vladivostok'

function validLocation(location) {
  return location && typeof location.id === 'string' && location.id &&
    typeof location.name === 'string' && location.name.trim() &&
    Number.isFinite(location.lat) && Math.abs(location.lat) <= 85.051129 &&
    Number.isFinite(location.lon) && Math.abs(location.lon) <= 180
}

export function routesFromLegacy(stops) {
  if (!Array.isArray(stops)) throw new Error('Некорректные данные маршрута Москва — Владивосток.')
  const locations = []
  stops.forEach((stop, index) => {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) return
    const { n, ...details } = stop
    locations.push({ ...details, id: `transsib-${index + 1}` })
  })
  if (!locations.length) throw new Error('В маршруте Москва — Владивосток нет точек.')
  return {
    version: 1,
    routes: [{ id: DEFAULT_ROUTE_ID, title: 'Москва — Владивосток', locations }],
  }
}

export function validateRoutes(data) {
  if (data?.version !== 1 || !Array.isArray(data.routes) ||
      (data.locations != null && !Array.isArray(data.locations))) {
    throw new Error('Некорректные данные маршрутов.')
  }

  const sharedLocations = new Map()
  for (const location of data.locations || []) {
    if (!validLocation(location) || sharedLocations.has(location.id)) {
      throw new Error('Некорректная или повторяющаяся локация.')
    }
    sharedLocations.set(location.id, location)
  }

  const routeIds = new Set()
  const routes = data.routes.map((route) => {
    if (!route || typeof route.id !== 'string' || !route.id || routeIds.has(route.id) ||
        typeof route.title !== 'string' || !route.title.trim()) {
      throw new Error('Некорректный или повторяющийся маршрут.')
    }
    routeIds.add(route.id)

    let locations = route.locations
    if (!Array.isArray(locations) && Array.isArray(route.points) && data.locations) {
      locations = route.points.map((point) => {
        const location = sharedLocations.get(point?.locationId)
        if (!location) throw new Error('В маршруте есть ссылка на отсутствующую локацию.')
        const { locationId, ...details } = point
        return { ...details, ...location, id: point.id || location.id }
      })
    }
    if (!Array.isArray(locations)) throw new Error('В маршруте должен быть список локаций.')

    const locationIds = new Set()
    for (const location of locations) {
      if (!validLocation(location) || locationIds.has(location.id)) {
        throw new Error('Некорректная или повторяющаяся локация в маршруте.')
      }
      locationIds.add(location.id)
    }

    return { id: route.id, title: route.title, locations }
  })

  return { version: 1, routes }
}

export function routeStops(data, routeId) {
  const route = data.routes.find((entry) => entry.id === routeId)
  if (!route) throw new Error('Маршрут недоступен.')
  return route.locations.map((location, index) => ({ ...location, n: index + 1 }))
}

export function routeUsedOnPages(pages, routeId) {
  return pages.some((page) => page.map?.routeId === routeId ||
    (page.items || []).some((item) => item.kind === 'map' && item.map?.routeId === routeId))
}
