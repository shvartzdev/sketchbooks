export const DEFAULT_ROUTE_ID = 'moscow-vladivostok'

export const stationDetails = {
  'Слюдянка-1': { shot: 'Мраморный вокзал Слюдянки, берег Байкала.' },
  Байкальск: { shot: 'Берег Южного Байкала.', info: 'Город у подножия Хамар-Дабана.' },
  Мысовая: { shot: 'Южное побережье Байкала.' },
  'Иркутск-Пасс.': { shot: 'Исторический вокзал Иркутска.', info: 'Вокзал построен в 1906–1907 годах.' },
  'Улан-Удэ': { shot: 'Вокзал и площадь перед ним.', info: 'Столица Бурятии.' },
  'Чита-2': { shot: 'Вокзал Читы.' },
  'Хабаровск-1': { shot: 'Вокзал Хабаровска.' },
  Владивосток: { shot: 'Вокзал Владивостока.', info: 'Конечная станция Транссиба.' },
  'Москва (Ярославский вокзал)': { shot: 'Ярославский вокзал.', info: 'Начало Транссиба.' },
  'Киров-Пасс.': { shot: 'Вокзал Кирова.' },
  'Пермь-2': { shot: 'Вокзал Перми.' },
  'Екатеринбург-Пасс.': { shot: 'Вокзал Екатеринбурга.' },
  'Красноярск-Пасс.': { shot: 'Вокзал Красноярска.' },
}

export function routeStopDetails(routeId, stop) {
  const details = routeId === DEFAULT_ROUTE_ID ? stationDetails[stop.name] : undefined
  return {
    name: stop.name,
    arrival: typeof stop.arr === 'string' ? stop.arr.trim() || '—' : '—',
    stay: typeof stop.stay === 'string' ? stop.stay.replace('⏱ ', '').trim() || '—' : '—',
    shot: details?.shot,
    info: details?.info,
  }
}

export function routeStopRadius(stop) {
  const duration = typeof stop.stay === 'string'
    ? stop.stay.match(/^\s*(?:⏱\s*)?(\d+)\s*мин(?:ут[аы]?)?\s*$/u)
    : null
  return Number(duration?.[1]) > 30 ? 4.5 : 3
}

function validLocation(location) {
  return location && typeof location.id === 'string' && location.id &&
    typeof location.name === 'string' && location.name.trim() &&
    Number.isFinite(location.lat) && Math.abs(location.lat) <= 85.051129 &&
    Number.isFinite(location.lon) && Math.abs(location.lon) <= 180
}

export function routesFromLegacy(stops) {
  if (!Array.isArray(stops)) throw new Error('Некорректные данные маршрута Москва — Владивосток.')
  const locations = []
  const addedStopIndex = stops.findIndex((stop) => stop.name === 'Кислый Ключ')
  stops.forEach((stop, index) => {
    if (!Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) return
    const { n, ...details } = stop
    const id = index === addedStopIndex
      ? 'transsib-kisly-klyuch'
      : `transsib-${index + 1 - (addedStopIndex >= 0 && index > addedStopIndex ? 1 : 0)}`
    locations.push({ ...details, id })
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
