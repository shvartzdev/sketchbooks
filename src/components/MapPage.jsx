import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { loadMapRoute, mapPageError, mapStopIndex, zoomForWidth } from '../lib/mapPages.js'
import { registerBookMap } from '../lib/bookMapInteractions.js'
import { DEFAULT_ROUTE_ID, routeStopDetails, routeStopRadius } from '../lib/routes.js'

export function MapCanvas({ config, interactive = false, onViewChange, fitRequest = 0, onRouteState, reloadRequest = 0 }) {
  const element = useRef(null)
  const instance = useRef(null)
  const view = useRef(config)
  const onChange = useRef(onViewChange)
  const onRoute = useRef(onRouteState)
  const resizing = useRef(false)
  const [stops, setStops] = useState([])
  const [error, setError] = useState('')
  const [tileError, setTileError] = useState(false)
  const [tooltip, setTooltip] = useState(null)
  onChange.current = onViewChange
  onRoute.current = onRouteState
  view.current = config

  useEffect(() => {
    if (!element.current || mapPageError(view.current)) return undefined
    const map = L.map(element.current, {
      zoomControl: interactive,
      attributionControl: true,
      dragging: interactive,
      scrollWheelZoom: false,
      doubleClickZoom: interactive,
      touchZoom: interactive,
      boxZoom: interactive,
      keyboard: interactive,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
      zoomSnap: 0,
      zoomDelta: 1,
      minZoom: 0,
      maxZoom: 19,
    })
    instance.current = map
    map.attributionControl.setPrefix(false)
    const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map)
    tiles.on('loading', () => setTileError(false))
    tiles.on('tileerror', () => setTileError(true))
    let previousWidth = 0
    const updateSize = () => {
      const width = element.current?.clientWidth
      if (!width) return
      const keepView = !interactive && previousWidth > 0
      const center = keepView ? map.getCenter() : view.current.center
      const zoom = keepView
        ? Math.max(0, Math.min(19, map.getZoom() + Math.log2(width / previousWidth)))
        : zoomForWidth(view.current, width)
      resizing.current = true
      map.invalidateSize({ animate: false, pan: false })
      map.setView(center, zoom, { animate: false })
      resizing.current = false
      previousWidth = width
    }
    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(element.current)
    let wheelTimer
    let wheelDelta = 0
    let wheelPoint
    const onWheel = (event) => {
      event.preventDefault()
      event.stopPropagation()
      wheelDelta += event.deltaY
      wheelPoint = map.mouseEventToContainerPoint(event)
      clearTimeout(wheelTimer)
      wheelTimer = setTimeout(() => {
        if (wheelDelta) map.setZoomAround(wheelPoint, map.getZoom() + (wheelDelta < 0 ? 1 : -1), { animate: false })
        wheelDelta = 0
      }, 80)
    }
    if (interactive) element.current.addEventListener('wheel', onWheel, { passive: false })
    const saveView = () => {
      if (resizing.current || !onChange.current || !map.getSize().x) return
      const center = map.getCenter()
      onChange.current({
        center: [center.lat, center.lng],
        zoom: map.getZoom(),
        width: map.getSize().x,
      })
    }
    map.on('moveend zoomend', saveView)
    return () => {
      clearTimeout(wheelTimer)
      element.current?.removeEventListener('wheel', onWheel)
      observer.disconnect()
      map.remove()
      instance.current = null
    }
  }, [interactive])

  useEffect(() => {
    const stage = element.current?.closest('.stage')
    if (interactive || !stage || !instance.current) return undefined
    return registerBookMap(stage, {
      element: element.current,
      map: instance.current,
      getConfig: () => view.current,
      getWheelDelta: L.DomEvent.getWheelDelta,
    })
  }, [interactive])

  useEffect(() => {
    let active = true
    setStops([])
    setError('')
    if (!config.routeId) {
      onRoute.current?.({ loading: false, error: '', stops: [] })
      return () => { active = false }
    }
    onRoute.current?.({ loading: true, error: '', stops: [] })
    loadMapRoute(config.routeId, import.meta.env.BASE_URL).then((points) => {
      if (!active) return
      setStops(points)
      onRoute.current?.({ loading: false, error: '', stops: points })
    }).catch((err) => {
      if (!active) return
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      onRoute.current?.({ loading: false, error: message, stops: [] })
    })
    return () => { active = false }
  }, [config.routeId, reloadRequest])

  useEffect(() => {
    const map = instance.current
    if (!map || !stops.length) return undefined
    const stage = element.current.closest('.stage')
    const group = L.layerGroup().addTo(map)
    L.polyline(stops.map((stop) => [stop.lat, stop.lon]), {
      color: '#e48a45', weight: 3, opacity: 0.9,
    }).addTo(group)
    stops.forEach((stop) => {
      L.circleMarker([stop.lat, stop.lon], {
        radius: routeStopRadius(stop), color: '#fff', weight: 1, fillColor: '#2f5141', fillOpacity: 0.9,
        interactive: false,
      }).addTo(group)
      const target = L.circleMarker([stop.lat, stop.lon], {
        radius: 8, stroke: false, fill: true, fillOpacity: 0,
        className: 'map-route-stop-hit',
      }).addTo(group)
      if (!stage) {
        target.on('mouseover mousemove', ({ originalEvent }) => {
          setTooltip({
            details: routeStopDetails(config.routeId, stop),
            x: originalEvent.clientX,
            y: originalEvent.clientY,
          })
        })
        target.on('mouseout', () => setTooltip(null))
      }
    })
    const clearTooltip = () => setTooltip(null)
    const onStagePointerMove = (event) => {
      const leaf = element.current?.closest('.leaf')
      const face = element.current?.closest('.face')
      const visibleFace = leaf && face &&
        ((leaf.classList.contains('leaf-current-left') && face.classList.contains('face-back')) ||
         (leaf.classList.contains('leaf-current-right') && face.classList.contains('face-front')))
      if (!visibleFace || event.pointerType === 'touch' || event.buttons ||
          event.target.closest?.('[data-no-drag], button, a')) {
        clearTooltip()
        return
      }
      const bounds = element.current.getBoundingClientRect()
      const faceBounds = face.getBoundingClientRect()
      const { clientX: x, clientY: y } = event
      if (x < Math.max(bounds.left, faceBounds.left) || x > Math.min(bounds.right, faceBounds.right) ||
          y < Math.max(bounds.top, faceBounds.top) || y > Math.min(bounds.bottom, faceBounds.bottom)) {
        clearTooltip()
        return
      }
      const size = map.getSize()
      if (!size.x || !size.y) return
      let closest = null
      let closestDistance = 8 ** 2
      for (const stop of stops) {
        const point = map.latLngToContainerPoint([stop.lat, stop.lon])
        const dx = x - (bounds.left + point.x * bounds.width / size.x)
        const dy = y - (bounds.top + point.y * bounds.height / size.y)
        const distance = dx * dx + dy * dy
        if (distance <= closestDistance) {
          closest = stop
          closestDistance = distance
        }
      }
      setTooltip(closest ? { details: routeStopDetails(config.routeId, closest), x, y } : null)
    }
    stage?.addEventListener('pointermove', onStagePointerMove)
    stage?.addEventListener('pointerleave', clearTooltip)
    stage?.addEventListener('pointerdown', clearTooltip, true)
    stage?.addEventListener('wheel', clearTooltip, true)
    const stop = stops[mapStopIndex(config, stops)]
    if (stop) {
      L.marker([stop.lat, stop.lon], {
        interactive: false,
        icon: L.divIcon({
          className: 'train-marker-icon',
          html: `<div class="train-marker">${config.routeId === DEFAULT_ROUTE_ID ? '002Э' : '●'}</div>`,
          iconSize: [38, 38],
          iconAnchor: [19, 19],
        }),
      }).addTo(group)
    } else {
      setError('Выбранная остановка маршрута не найдена.')
    }
    return () => {
      stage?.removeEventListener('pointermove', onStagePointerMove)
      stage?.removeEventListener('pointerleave', clearTooltip)
      stage?.removeEventListener('pointerdown', clearTooltip, true)
      stage?.removeEventListener('wheel', clearTooltip, true)
      group.remove()
      setTooltip(null)
    }
  }, [stops, config.stop, config.stopId, config.routeId, interactive])

  useEffect(() => {
    if (!fitRequest || !stops.length || !instance.current) return
    instance.current.fitBounds(stops.map((stop) => [stop.lat, stop.lon]), {
      padding: [24, 24], animate: false,
    })
  }, [fitRequest, stops])

  const invalid = mapPageError(config)
  return (
    <div className={'map-page-canvas' + (interactive ? ' is-editable' : '')}>
      {!invalid && <div className="map-page-leaflet" ref={element} />}
      {(invalid || error || tileError) && (
        <div className="map-page-error" role="alert">
          {invalid || error || 'Не удалось загрузить подложку карты. Проверьте подключение к интернету.'}
        </div>
      )}
      {tooltip && createPortal(
        <div
          className="map-route-tooltip"
          role="tooltip"
          style={{
            left: Math.max(12, Math.min(tooltip.x + 12, window.innerWidth - 252)),
            top: tooltip.y + (tooltip.y > window.innerHeight / 2 ? -12 : 12),
            transform: tooltip.y > window.innerHeight / 2 ? 'translateY(-100%)' : undefined,
          }}
        >
          <strong>{tooltip.details.name}</strong>
          <div className="map-route-tooltip-stay">
            <span>{config.routeId === DEFAULT_ROUTE_ID ? 'Прибытие (местное время)' : 'Прибытие'}</span> {tooltip.details.arrival}
          </div>
          <div className="map-route-tooltip-stay"><span>Стоянка</span> {tooltip.details.stay}</div>
          {tooltip.details.shot && <p>📷 {tooltip.details.shot}</p>}
          {tooltip.details.info && <p>{tooltip.details.info}</p>}
        </div>,
        document.body,
      )}
    </div>
  )
}

export default function MapPage({ config, thumbs = false }) {
  if (thumbs) return <div className="map-page-thumb" aria-label="Страница карты">Карта</div>
  return <MapCanvas key={JSON.stringify(config)} config={config} />
}
