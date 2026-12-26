import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { DEFAULT_ROUTE_ID, routeStops } from '../lib/routes.js'
import { loadRoutesData } from '../lib/routeStore.js'

const stationDetails = {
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

const cleanName = (name) => name?.replace('Пасс.', 'пас.')
const validPoint = (stop) => Number.isFinite(stop.lat) && Number.isFinite(stop.lon)
const significantStations = new Set([
  'Москва (Ярославский вокзал)', 'Ярославль (Московский вокзал)', 'Киров-Пасс.',
  'Пермь-2', 'Екатеринбург-Пасс.', 'Тюмень', 'Омск-Пасс.', 'Новосибирск-главный',
  'Красноярск-Пасс.', 'Иркутск-Пасс.', 'Улан-Удэ', 'Чита-2', 'Сковородино',
  'Хабаровск-1', 'Владивосток',
])

export default function MapLens({ section, sections, onClose, onGoSection, onSaveLocation, pickRequest, editable, targetType }) {
  const mapElement = useRef(null)
  const map = useRef(null)
  const routeLine = useRef(null)
  const passedLine = useRef(null)
  const trainMarker = useRef(null)
  const routeMarkers = useRef(null)
  const addingRef = useRef(false)
  const [routeData, setRouteData] = useState(null)
  const [activeRouteId, setActiveRouteId] = useState(DEFAULT_ROUTE_ID)
  const [routeError, setRouteError] = useState('')
  const [routeOpen, setRouteOpen] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const [activeStop, setActiveStop] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [fog, setFog] = useState(false)
  const [adding, setAdding] = useState(false)
  const [picked, setPicked] = useState(null)
  const [placeName, setPlaceName] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('route')
  const [detailsIndex, setDetailsIndex] = useState(null)
  const [fogSize, setFogSize] = useState({ width: 0, height: 0 })
  const [fogHoles, setFogHoles] = useState([])
  const lastPickRequest = useRef(0)

  addingRef.current = adding

  useEffect(() => {
    if (pickRequest === lastPickRequest.current) return
    lastPickRequest.current = pickRequest
    setPicked(null)
    setAdding(true)
  }, [pickRequest])

  useEffect(() => {
    let cancelled = false
    loadRoutesData().then((data) => {
      if (!cancelled) {
        setRouteData(data)
        setActiveRouteId((current) => data.routes.some((route) => route.id === current)
          ? current
          : data.routes.find((route) => route.id === DEFAULT_ROUTE_ID)?.id ?? data.routes[0]?.id ?? null)
      }
    }).catch((error) => {
      if (!cancelled) setRouteError(error instanceof Error ? error.message : String(error))
    })
    return () => { cancelled = true }
  }, [])

  const selectedRoute = routeData?.routes.find((route) => route.id === activeRouteId)
  const stops = useMemo(
    () => selectedRoute ? routeStops(routeData, selectedRoute.id) : [],
    [routeData, selectedRoute],
  )
  const routePoints = useMemo(() => stops.filter(validPoint), [stops])
  const currentStop = stops[activeStop]
  const detailsStop = detailsIndex == null ? null : stops[detailsIndex]
  const filteredStops = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase('ru')
    let result = stops.filter((stop) => cleanName(stop.name).toLocaleLowerCase('ru').includes(needle))
    if (sort !== 'route') {
      result = result.filter((stop) => {
        const detail = stationDetails[stop.name] || {}
        if (sort === 'shots') return Boolean(detail.shot)
        if (sort === 'info') return Boolean(detail.info)
        return Boolean(detail.shot && detail.info)
      })
    }
    return result
  }, [search, sort, stops])

  useEffect(() => {
    const element = mapElement.current
    if (!element || map.current) return undefined
    const instance = L.map(element, {
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: true,
      preferCanvas: true,
    }).setView(
      section?.lat != null && section?.lon != null
        ? [section.lat, section.lon]
        : [55, 90],
      section?.lat != null && section?.lon != null ? 7 : 3,
    )
    map.current = instance
    instance.attributionControl.setPrefix(false)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(instance)
    instance.on('click', (event) => {
      if (!addingRef.current) return
      setPicked({ lat: event.latlng.lat, lon: event.latlng.lng })
      setPlaceName('')
      setSaveError('')
      addingRef.current = false
      setAdding(false)
    })
    return () => {
      instance.remove()
      map.current = null
    }
  }, [])

  useEffect(() => {
    if (!map.current || !section || section.lat == null || section.lon == null) return
    map.current.setView([section.lat, section.lon], map.current.getZoom(), { animate: false })
  }, [section?.lat, section?.lon])

  useEffect(() => {
    const instance = map.current
    if (!instance) return
    const markers = L.layerGroup().addTo(instance)
    sections.filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lon)).forEach((item) => {
      const marker = L.circleMarker([item.lat, item.lon], {
        radius: 7,
        color: '#fff',
        weight: 2,
        fillColor: item.id === section?.id ? '#be6b55' : '#2f5141',
        fillOpacity: 1,
      }).addTo(markers)
      marker.bindTooltip(item.locationName || item.title, { direction: 'top' })
      marker.on('click', () => onGoSection?.(item.pageId))
    })
    return () => { markers.remove() }
  }, [sections, section?.id, onGoSection])

  useEffect(() => {
    const instance = map.current
    if (!instance) return
    if (routeLine.current) routeLine.current.remove()
    if (passedLine.current) passedLine.current.remove()
    if (trainMarker.current) trainMarker.current.remove()
    if (routeMarkers.current) routeMarkers.current.remove()
    routeLine.current = null
    passedLine.current = null
    trainMarker.current = null
    routeMarkers.current = null
    if (!routeOpen || !routePoints.length) return

    const points = routePoints.map((stop) => [stop.lat, stop.lon])
    routeMarkers.current = L.layerGroup().addTo(instance)
    routeLine.current = L.polyline(points, {
      color: '#e48a45',
      weight: 3,
      opacity: 0.9,
      lineCap: 'round',
      dashArray: '2 8',
    }).addTo(routeMarkers.current)
    const passed = routePoints.filter((stop) => stop.n <= (currentStop?.n ?? 1)).map((stop) => [stop.lat, stop.lon])
    passedLine.current = L.polyline(passed, {
      color: '#2f5141',
      weight: 5,
      opacity: 0.95,
      lineCap: 'round',
    }).addTo(instance)
    routePoints.forEach((stop) => {
      const marker = L.circleMarker([stop.lat, stop.lon], {
        radius: stop.n === currentStop?.n ? 7 : 3,
        color: '#fff',
        weight: 1.5,
        fillColor: stop.n === currentStop?.n ? '#e48a45' : '#2f5141',
        fillOpacity: 0.9,
      }).addTo(routeMarkers.current)
      marker.bindTooltip(`${stop.n}. ${cleanName(stop.name)}`, { direction: 'top' })
      marker.on('click', () => {
        const index = stops.findIndex((item) => item.n === stop.n)
        setActiveStop(index)
        setDetailsIndex(index)
      })
    })
    if (currentStop && validPoint(currentStop)) {
      const icon = L.divIcon({
        className: 'train-marker-icon',
        html: `<div class="train-marker">${activeRouteId === DEFAULT_ROUTE_ID ? '002Э' : '●'}</div>`,
        iconSize: [38, 38],
        iconAnchor: [19, 19],
      })
      trainMarker.current = L.marker([currentStop.lat, currentStop.lon], { icon, zIndexOffset: 1000 }).addTo(instance)
    }
  }, [routeOpen, routePoints, currentStop, stops])

  useEffect(() => {
    const instance = map.current
    if (!routeOpen || !fog || !instance) {
      setFogHoles([])
      return undefined
    }
    const update = () => {
      const size = instance.getSize()
      setFogSize({ width: size.x, height: size.y })
      const revealed = [
        ...stops.slice(0, activeStop + 1).filter(validPoint),
        ...sections.filter((item) => Number.isFinite(item.lat) && Number.isFinite(item.lon)),
      ]
      setFogHoles(revealed.map((point) => {
        const pixel = instance.latLngToContainerPoint([point.lat, point.lon])
        const important = significantStations.has(point.name)
        return { x: pixel.x, y: pixel.y, radius: important ? 48 : 24 }
      }))
    }
    update()
    instance.on('moveend zoomend resize', update)
    return () => instance.off('moveend zoomend resize', update)
  }, [routeOpen, fog, stops, activeStop, sections])

  useEffect(() => {
    const instance = map.current
    if (!instance) return undefined
    const frame = requestAnimationFrame(() => {
      instance.invalidateSize({ animate: false, pan: false })
      if (routeOpen && routePoints.length) {
        const width = instance.getSize().x
        const panelWidth = listOpen && width > 700 ? Math.min(400, width * 0.42) : 40
        instance.fitBounds(L.latLngBounds(routePoints.map((stop) => [stop.lat, stop.lon])), {
          paddingTopLeft: [40, 100],
          paddingBottomRight: [panelWidth, 180],
          animate: false,
        })
      } else if (!routeOpen && Number.isFinite(section?.lat) && Number.isFinite(section?.lon)) {
        instance.setView([section.lat, section.lon], 7, { animate: false })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [routeOpen, routePoints, listOpen])

  useEffect(() => {
    if (!playing || stops.length < 2) return undefined
    const timer = window.setInterval(() => {
      setActiveStop((index) => {
        if (index >= stops.length - 1) {
          setPlaying(false)
          return 0
        }
        return index + 1
      })
    }, 1800 / speed)
    return () => window.clearInterval(timer)
  }, [playing, speed, stops.length])

  const openRoute = () => {
    setRouteOpen(true)
    setActiveStop(0)
    setDetailsIndex(null)
    setPlaying(false)
  }

  const selectStop = (stop) => {
    const index = stops.indexOf(stop)
    if (index < 0) return
    setActiveStop(index)
    setDetailsIndex(index)
    if (validPoint(stop)) map.current?.panTo([stop.lat, stop.lon])
  }

  const savePlace = async (event) => {
    event.preventDefault()
    if (!picked || !placeName.trim() || saving) return
    setSaving(true)
    setSaveError('')
    try {
      await onSaveLocation({
        locationName: placeName.trim(),
        lat: picked.lat,
        lon: picked.lon,
      })
      setPicked(null)
      setPlaceName('')
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <aside className={`map-lens ${routeOpen ? 'map-lens-route' : 'map-lens-section'}`}>
      <header className="map-lens-head">
        <div className="map-lens-title">
          <span className="map-lens-kicker">{routeOpen ? 'Маршрут' : 'Карта'}</span>
          <strong>{routeOpen ? selectedRoute?.title || 'Маршрут' : section?.locationName || 'Выберите место на карте'}</strong>
        </div>
        <div className="map-lens-actions">
          {!routeOpen ? (
            <>
              {editable && <button type="button" className={adding ? 'is-active' : ''} onClick={() => {
                setPicked(null)
                setAdding((value) => !value)
              }}>{adding ? 'Нажмите на карту…' : '＋ Место'}</button>}
              <button type="button" onClick={openRoute} disabled={!selectedRoute}>
                {selectedRoute ? `Маршрут · ${selectedRoute.title}` : 'Маршруты недоступны'}
              </button>
            </>
          ) : (
            <>
              {routeData?.routes.length > 1 && (
                <select className="route-lens-select" aria-label="Маршрут" value={activeRouteId || ''}
                  onChange={(event) => {
                    setActiveRouteId(event.target.value)
                    setActiveStop(0)
                    setDetailsIndex(null)
                    setPlaying(false)
                  }}>
                  {routeData.routes.map((route) => <option key={route.id} value={route.id}>{route.title}</option>)}
                </select>
              )}
              <button type="button" onClick={() => setFog((value) => !value)} className={fog ? 'is-active' : ''}>Туман</button>
              {editable && <button type="button" onClick={() => setAdding((value) => !value)} className={adding ? 'is-active' : ''}>
                {adding ? 'Нажмите на карту…' : '＋ Место'}
              </button>}
              <button type="button" onClick={() => setListOpen((value) => !value)}>
                {listOpen ? 'Скрыть остановки' : `Остановки · ${stops.length}`}
              </button>
              <button type="button" onClick={() => {
                setRouteOpen(false)
                setPlaying(false)
              }}>К карте</button>
            </>
          )}
          <button type="button" aria-label="Закрыть карту" onClick={onClose}>×</button>
        </div>
      </header>

      <div className="map-lens-stage">
        <div ref={mapElement} className="map-lens-map" />
        {!routeOpen && <div className="map-lens-bezel" aria-hidden="true" />}
        {adding && <div className="map-lens-hint">Нажмите на карту, чтобы отметить локацию {targetType === 'section' ? 'раздела' : 'разворота'}</div>}
        {routeOpen && currentStop && (
          <section className="route-journey-card" aria-live="polite">
            <div className="route-journey-heading">
              <div><span>Текущая станция</span><strong>{cleanName(currentStop.name)}</strong></div>
              <b>{String(activeStop + 1).padStart(3, '0')} <small>/ {stops.length}</small></b>
            </div>
            <div className="route-progress"><span style={{ width: `${stops.length > 1 ? activeStop / (stops.length - 1) * 100 : 0}%` }} /></div>
            <div className="route-times">
              <span>В пути<strong>{currentStop.elapsed || '—'}</strong></span>
              <span>Прибытие<strong>{currentStop.arr && currentStop.arr !== '—' ? currentStop.arr : '—'}</strong></span>
              <span>Стоянка<strong>{currentStop.stay?.replace('⏱ ', '') || '—'}</strong></span>
            </div>
            <div className="route-controls">
              <button type="button" className={playing ? 'playing' : ''} aria-label={playing ? 'Пауза' : 'Воспроизвести маршрут'}
                onClick={() => setPlaying((value) => !value)}>{playing ? 'Ⅱ' : '▶'}</button>
              <div>{[1, 2, 4].map((value) => (
                <button type="button" key={value} className={speed === value ? 'is-active' : ''} onClick={() => setSpeed(value)}>{value}×</button>
              ))}</div>
            </div>
          </section>
        )}
        {routeOpen && listOpen && (
          <section className="route-stops-panel">
            <div className="route-panel-head">
              <div><span>Маршрут следования</span><strong>{stops.length} остановок</strong></div>
              <button type="button" aria-label="Закрыть список" onClick={() => setListOpen(false)}>×</button>
            </div>
            <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Найти станцию" />
            <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Фильтр остановок">
              <option value="route">Все остановки по маршруту</option>
              <option value="shots">С кадрами</option>
              <option value="info">Со справкой</option>
              <option value="both">Кадр и справка</option>
            </select>
            {routeError && <p role="alert">{routeError}</p>}
            <div className="route-stops-list">
              {filteredStops.map((stop) => (
                <button type="button" key={stop.n} className={stop.n === currentStop?.n ? 'active' : ''}
                  onClick={() => selectStop(stop)}>
                  <span>{String(stop.n).padStart(3, '0')}</span>
                  <span className="route-stop-name"><strong>{cleanName(stop.name)}</strong><small>{stop.elapsed || 'Точка маршрута'}</small></span>
                  <time>{stop.dep && stop.dep !== '—' ? stop.dep : stop.arr || '—'}</time>
                </button>
              ))}
            </div>
            {detailsStop && (
              <article className="route-station-details">
                <button type="button" onClick={() => setDetailsIndex(null)}>← К списку</button>
                <span>ОСТАНОВКА {String(detailsStop.n).padStart(3, '0')}</span>
                <h3>{cleanName(detailsStop.name)}</h3>
                {stationDetails[detailsStop.name]?.shot && <p>📷 {stationDetails[detailsStop.name].shot}</p>}
                {stationDetails[detailsStop.name]?.info && <p>{stationDetails[detailsStop.name].info}</p>}
                <p>Прибытие: {detailsStop.arr && detailsStop.arr !== '—' ? detailsStop.arr : '—'}</p>
                <p>Отправление: {detailsStop.dep && detailsStop.dep !== '—' ? detailsStop.dep : '—'}</p>
                {detailsStop.elapsed && <p>В пути: {detailsStop.elapsed}</p>}
              </article>
            )}
          </section>
        )}
        {routeOpen && fog && fogSize.width > 0 && (
          <svg className="route-fog" viewBox={`0 0 ${fogSize.width} ${fogSize.height}`} aria-hidden="true">
            <defs>
              <filter id="route-fog-blur"><feGaussianBlur stdDeviation="12" /></filter>
              <mask id="route-fog-mask" maskUnits="userSpaceOnUse">
                <rect width={fogSize.width} height={fogSize.height} fill="white" />
                {fogHoles.map((hole, index) => (
                  <circle key={index} cx={hole.x} cy={hole.y} r={hole.radius} fill="black" filter="url(#route-fog-blur)" />
                ))}
              </mask>
            </defs>
            <rect width={fogSize.width} height={fogSize.height} fill="#e8ece8" fillOpacity=".58" mask="url(#route-fog-mask)" />
          </svg>
        )}
      </div>

      {!routeOpen && (
        <div className="map-lens-footer">
          <button type="button" aria-label="Приблизить" onClick={() => map.current?.zoomIn()}>+</button>
          <span>{section?.title || 'Локация разворота'}</span>
          <button type="button" aria-label="Отдалить" onClick={() => map.current?.zoomOut()}>−</button>
        </div>
      )}

      {picked && (
        <form className="map-place-form" onSubmit={savePlace}>
          <b>Локация {targetType === 'section' ? 'раздела' : 'разворота'}</b>
          <span>{picked.lat.toFixed(4)}, {picked.lon.toFixed(4)}</span>
          <input autoFocus maxLength={80} required value={placeName} onChange={(event) => setPlaceName(event.target.value)}
            placeholder="Название места" />
          {saveError && <p role="alert">{saveError}</p>}
          <div>
            <button type="button" disabled={saving} onClick={() => setPicked(null)}>Отмена</button>
            <button type="submit" disabled={saving || !placeName.trim()}>{saving ? 'Сохраняем…' : 'Сохранить'}</button>
          </div>
        </form>
      )}
      {routeOpen && routeError && !listOpen && <p className="map-route-error" role="alert">{routeError}</p>}
    </aside>
  )
}
