import { loadRoutesData } from './routeStore.js'
import { DEFAULT_ROUTE_ID, routeStops } from './routes.js'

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
  if (map.routeId != null && (typeof map.routeId !== 'string' || !map.routeId)) {
    return 'Некорректный маршрут страницы карты.'
  }
  if (map.stopId != null && (typeof map.stopId !== 'string' || !map.stopId)) {
    return 'Некорректная остановка маршрута.'
  }
  return ''
}

export function mapStopIndex(map, stops) {
  if (map.stopId != null) return stops.findIndex((stop) => stop.id === map.stopId)
  const addedStopIndex = map.routeId === DEFAULT_ROUTE_ID
    ? stops.findIndex((stop) => stop.id === 'transsib-kisly-klyuch')
    : -1
  if (addedStopIndex >= 0) {
    const originalStopIndex = stops.findIndex((stop) => stop.id === `transsib-${map.stop + 1}`)
    if (originalStopIndex >= 0) return originalStopIndex
    return map.stop >= addedStopIndex ? map.stop + 1 : map.stop
  }
  return map.stop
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

export async function loadMapRoute(routeId, baseUrl, options) {
  const data = await loadRoutesData(baseUrl, options)
  const points = routeStops(data, routeId)
  return points.filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lon))
}
