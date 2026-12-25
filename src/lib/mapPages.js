export const MAP_ROUTES = [
  { id: 'moscow-vladivostok', title: 'Москва — Владивосток', file: 'route-stops.json' },
]

export const newMapPage = () => ({
  center: [55, 90],
  zoom: 3,
  width: 500,
  routeId: null,
  stop: 0,
})

export function mapPageError(map) {
  if (!map || !Array.isArray(map.center) || map.center.length !== 2 ||
      !map.center.every(Number.isFinite) || Math.abs(map.center[0]) > 85.051129 ||
      !Number.isFinite(map.zoom) || map.zoom < 0 || map.zoom > 19 ||
      !Number.isFinite(map.width) || map.width <= 0 ||
      !Number.isInteger(map.stop) || map.stop < 0) {
    return 'Некорректные данные страницы карты.'
  }
  if (map.routeId != null && !MAP_ROUTES.some((route) => route.id === map.routeId)) {
    return 'Маршрут страницы карты недоступен.'
  }
  return ''
}

export function zoomForWidth(map, width) {
  return Math.max(0, Math.min(19, map.zoom + Math.log2(width / map.width)))
}

export function mapItemFrame(item) {
  const { x, y, w, h } = item.frame
  return { x: x * 2 - item.side, y, w: w * 2, h }
}

export function mapIntersectsPage(item) {
  const frame = mapItemFrame(item)
  return frame.x < 1 && frame.x + frame.w > 0 && frame.y < 1 && frame.y + frame.h > 0
}

export async function loadMapRoute(routeId, baseUrl) {
  const route = MAP_ROUTES.find((item) => item.id === routeId)
  if (!route) throw new Error('Маршрут страницы карты недоступен.')
  let response
  try {
    response = await fetch(`${baseUrl}${route.file}`)
  } catch (error) {
    throw new Error('Не удалось загрузить маршрут. Проверьте соединение и повторите попытку.', { cause: error })
  }
  if (!response.ok) throw new Error(`Не удалось загрузить маршрут (${response.status}).`)
  const stops = await response.json()
  if (!Array.isArray(stops)) throw new Error('Некорректные данные маршрута.')
  const points = stops.filter((stop) => Number.isFinite(stop.lat) && Number.isFinite(stop.lon))
  if (!points.length) throw new Error('В маршруте нет точек.')
  return points
}
