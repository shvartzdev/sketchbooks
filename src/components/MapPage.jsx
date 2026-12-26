import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { loadMapRoute, mapPageError, zoomForWidth } from '../lib/mapPages.js'
import { DEFAULT_ROUTE_ID } from '../lib/routes.js'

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
    const updateSize = () => {
      const width = element.current?.clientWidth
      if (!width) return
      resizing.current = true
      map.invalidateSize({ animate: false, pan: false })
      map.setView(view.current.center, zoomForWidth(view.current, width), { animate: false })
      resizing.current = false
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
    const group = L.layerGroup().addTo(map)
    L.polyline(stops.map((stop) => [stop.lat, stop.lon]), {
      color: '#e48a45', weight: 3, opacity: 0.9, dashArray: '2 8',
    }).addTo(group)
    stops.forEach((stop) => L.circleMarker([stop.lat, stop.lon], {
      radius: 3, color: '#fff', weight: 1, fillColor: '#2f5141', fillOpacity: 0.9,
    }).addTo(group))
    const stop = stops[config.stop]
    if (stop) {
      L.marker([stop.lat, stop.lon], {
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
    return () => group.remove()
  }, [stops, config.stop, interactive])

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
    </div>
  )
}

export default function MapPage({ config, thumbs = false }) {
  if (thumbs) return <div className="map-page-thumb" aria-label="Страница карты">Карта</div>
  return <MapCanvas key={JSON.stringify(config)} config={config} />
}
