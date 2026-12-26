import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { listBooks, listPages, uid } from '../lib/db.js'
import { routeUsedOnPages, validateRoutes } from '../lib/routes.js'
import { loadRoutesData, saveRoutesData } from '../lib/routeStore.js'
import { Confirm } from './Dialog.jsx'

async function allPages() {
  const books = await listBooks()
  const pages = await Promise.all(books.map((book) => listPages(book.id)))
  return pages.flat()
}

function countRouteUses(pages, routeId) {
  return pages.filter((page) => routeUsedOnPages([page], routeId)).length
}

function locationsLabel(count) {
  const mod10 = count % 10
  const mod100 = count % 100
  const word = mod10 === 1 && mod100 !== 11
    ? 'локация'
    : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
      ? 'локации'
      : 'локаций'
  return `${count} ${word}`
}

export default function RouteManager({ prepare = async () => true, folder }) {
  const [saved, setSaved] = useState(null)
  const [draft, setDraft] = useState(null)
  const [pages, setPages] = useState([])
  const [routeId, setRouteId] = useState(null)
  const [addingLocation, setAddingLocation] = useState(false)
  const [locationDraft, setLocationDraft] = useState({ name: '', lat: '', lon: '' })
  const [confirm, setConfirm] = useState(null)
  const [loading, setLoading] = useState(true)
  const [usageReady, setUsageReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setUsageReady(false)
    setError('')
    try {
      const safeToCheckUsage = await prepare()
      const [data, all] = await Promise.all([loadRoutesData(), allPages()])
      setSaved(data)
      setDraft(data)
      setPages(all)
      setUsageReady(safeToCheckUsage)
      setRouteId((current) => data.routes.some((route) => route.id === current)
        ? current
        : data.routes[0]?.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [folder, prepare])

  useEffect(() => { load() }, [load])

  const selectedRoute = draft?.routes.find((route) => route.id === routeId)
  const dirty = saved && draft && JSON.stringify(saved) !== JSON.stringify(draft)
  const routeUsage = useMemo(() => Object.fromEntries(
    (draft?.routes || []).map((route) => [route.id, countRouteUses(pages, route.id)]),
  ), [draft, pages])
  const footerMessage = error || notice || (!usageReady
    ? 'Удаление маршрутов временно недоступно: разрешите чтение привязанной папки, чтобы проверить все карты.'
    : dirty
      ? 'Есть несохранённые изменения.'
      : 'Сохраните маршруты, чтобы обновить общий файл в public/data.')
  const footerMessageRole = error ? 'alert' : notice || !usageReady ? 'status' : undefined

  const updateRoute = (id, transform) => {
    setDraft((current) => ({
      ...current,
      routes: current.routes.map((route) => route.id === id ? transform(route) : route),
    }))
    setError('')
    setNotice('')
  }

  const save = async () => {
    if (!draft || saving) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const valid = validateRoutes(draft)
      const removed = saved.routes.filter((route) => !valid.routes.some((item) => item.id === route.id))
      if (removed.length && !usageReady) {
        throw new Error('Сначала разрешите доступ к папке данных, чтобы проверить, какие карты используют маршрут.')
      }
      const freshPages = await allPages()
      const inUse = removed.find((route) => routeUsedOnPages(freshPages, route.id))
      if (inUse) throw new Error(`Маршрут «${inUse.title}» используется картами и не может быть удалён.`)
      const result = await saveRoutesData(valid, { requestPermission: true })
      setSaved(valid)
      setDraft(valid)
      setPages(freshPages)
      setNotice(result.synced
        ? 'Маршруты сохранены в браузере и в папке данных.'
        : result.reason === 'permission'
          ? 'Маршруты сохранены в браузере. Разрешите запись в папку и сохраните ещё раз, чтобы подготовить витрину.'
          : result.reason === 'error'
            ? `Маршруты сохранены в браузере, но файл витрины не обновлён: ${result.error}`
          : 'Маршруты сохранены в браузере. Привяжите public/data и сохраните ещё раз, чтобы подготовить витрину.')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const createRoute = () => {
    const id = `route-${uid()}`
    setDraft((current) => ({
      ...current,
      routes: [...current.routes, { id, title: 'Новый маршрут', locations: [] }],
    }))
    setRouteId(id)
    setError('')
    setNotice('')
  }

  const addLocationToRoute = (event) => {
    event.preventDefault()
    if (!locationDraft.name.trim()) {
      setError('Укажите название локации.')
      return
    }
    if (locationDraft.lat === '' || locationDraft.lon === '') {
      setError('Выберите точку на карте.')
      return
    }
    const route = draft.routes.find((item) => item.id === routeId)
    if (!route) {
      setError('Сначала выберите маршрут.')
      return
    }
    const location = {
      id: `location-${uid()}`,
      name: locationDraft.name.trim(),
      lat: Number(locationDraft.lat),
      lon: Number(locationDraft.lon),
    }
    const next = {
      ...draft,
      routes: draft.routes.map((item) => item.id === route.id
        ? { ...item, locations: [...item.locations, location] }
        : item),
    }
    try {
      setDraft(validateRoutes(next))
      setAddingLocation(false)
      setLocationDraft({ name: '', lat: '', lon: '' })
      setError('')
      setNotice(`«${location.name}» добавлена только в «${route.title}».`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const removeRoute = () => {
    const route = draft.routes.find((item) => item.id === confirm.id)
    setConfirm(null)
    if (!route) return
    if (!usageReady) {
      setError('Сначала разрешите доступ к папке данных, чтобы проверить, какие карты используют маршрут.')
      return
    }
    if (routeUsage[route.id]) {
      setError(`Маршрут «${route.title}» используется картой и не может быть удалён.`)
      return
    }
    const nextRoutes = draft.routes.filter((item) => item.id !== route.id)
    setDraft((current) => ({ ...current, routes: nextRoutes }))
    setRouteId(nextRoutes[0]?.id ?? null)
    setError('')
    setNotice('')
  }

  if (loading) return <p className="muted center">Загружаем маршруты…</p>
  if (!draft) return <div className="route-manager-message" role="alert">{error || 'Маршруты недоступны.'}</div>

  return (
    <main className="route-manager">
      <div className="route-manager-layout">
        <aside className="route-manager-list">
          <button type="button" className="btn btn-primary" onClick={createRoute}>＋ Новый маршрут</button>
          {draft.routes.map((route) => (
            <button type="button" key={route.id}
              className={'route-manager-card' + (route.id === routeId ? ' is-selected' : '')}
              onClick={() => {
                setRouteId(route.id)
                setAddingLocation(false)
                setError('')
                setNotice('')
              }}>
              <strong>{route.title}</strong>
              <span>{locationsLabel(route.locations.length)}{routeUsage[route.id] ? ` · ${routeUsage[route.id]} карт` : ''}</span>
            </button>
          ))}
        </aside>

        {selectedRoute ? (
          <section className="route-manager-editor">
            <div className="route-manager-heading">
              <label>Название маршрута
                <input value={selectedRoute.title} maxLength={100}
                  onChange={(event) => updateRoute(selectedRoute.id, (route) => ({ ...route, title: event.target.value }))} />
              </label>
              <button type="button" className="btn btn-danger"
                disabled={!usageReady || Boolean(routeUsage[selectedRoute.id])}
                title={!usageReady ? 'Сначала проверьте все карты' : routeUsage[selectedRoute.id] ? 'Маршрут выбран на карте' : ''}
                onClick={() => setConfirm({ id: selectedRoute.id, title: selectedRoute.title })}>
                Удалить маршрут
              </button>
            </div>
            <p className="route-manager-help">
              У каждого маршрута свой список локаций. Точка с карты добавится только в выбранный маршрут.
            </p>

            {addingLocation ? (
              <form className="route-manager-map-field" onSubmit={addLocationToRoute}>
                <span>Новая локация маршрута «{selectedRoute.title}»</span>
                <label>Название локации
                  <input required maxLength={100} value={locationDraft.name}
                    onChange={(event) => setLocationDraft((current) => ({ ...current, name: event.target.value }))} />
                </label>
                <p className="route-manager-help">Выберите точку на карте, укажите её название и добавьте в маршрут.</p>
                <LocationMapPicker
                  value={locationDraft}
                  onPick={({ lat, lon }) => setLocationDraft((current) => ({
                    ...current,
                    lat: lat.toFixed(6),
                    lon: lon.toFixed(6),
                  }))}
                />
                {locationDraft.lat && locationDraft.lon && (
                  <small>Выбраны координаты: {locationDraft.lat}, {locationDraft.lon}</small>
                )}
                <div className="route-manager-location-actions">
                  <button type="button" className="btn" onClick={() => {
                    setAddingLocation(false)
                    setLocationDraft({ name: '', lat: '', lon: '' })
                    setError('')
                  }}>Отмена</button>
                  <button type="submit" className="btn btn-primary">Добавить в маршрут</button>
                </div>
              </form>
            ) : (
              <button type="button" className="btn" onClick={() => {
                setAddingLocation(true)
                setLocationDraft({ name: '', lat: '', lon: '' })
                setError('')
                setNotice('')
              }}>＋ Добавить локацию на карте</button>
            )}

            {selectedRoute.locations.length === 0 ? (
              <p className="muted">В этом маршруте пока нет локаций.</p>
            ) : (
              <ol className="route-manager-points">
                {selectedRoute.locations.map((location, index) => (
                  <li key={location.id}>
                    <span className="route-manager-order">{index + 1}</span>
                    <span className="route-manager-point-name">
                      <strong>{location.name}</strong>
                      <small>{location.lat.toFixed(4)}, {location.lon.toFixed(4)}</small>
                    </span>
                    <button type="button" className="link-btn" aria-label={`Переместить локацию ${index + 1} выше`}
                      disabled={index === 0} onClick={() => updateRoute(selectedRoute.id, (route) => {
                        const locations = [...route.locations]
                        ;[locations[index - 1], locations[index]] = [locations[index], locations[index - 1]]
                        return { ...route, locations }
                      })}>↑</button>
                    <button type="button" className="link-btn" aria-label={`Переместить локацию ${index + 1} ниже`}
                      disabled={index === selectedRoute.locations.length - 1} onClick={() => updateRoute(selectedRoute.id, (route) => {
                        const locations = [...route.locations]
                        ;[locations[index], locations[index + 1]] = [locations[index + 1], locations[index]]
                        return { ...route, locations }
                      })}>↓</button>
                    <button type="button" className="link-btn danger" aria-label={`Убрать ${location.name} из маршрута`}
                      onClick={() => updateRoute(selectedRoute.id, (route) => ({
                        ...route,
                        locations: route.locations.filter((item) => item.id !== location.id),
                      }))}>Убрать</button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        ) : (
          <section className="route-manager-editor route-manager-empty">
            <p>Маршрутов пока нет.</p>
            <button type="button" className="btn btn-primary" onClick={createRoute}>Создать маршрут</button>
          </section>
        )}
      </div>

      <footer className="route-manager-footer">
        <span className={`muted small${error ? ' route-manager-footer-error' : ''}`}
          role={footerMessageRole}>
          {footerMessage}
        </span>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>
          {saving ? 'Сохраняем…' : dirty ? 'Сохранить изменения' : 'Сохранить маршруты'}
        </button>
      </footer>

      {confirm && (
        <Confirm
          title={`Удалить маршрут «${confirm.title}»?`}
          text="Маршрут нельзя удалить, пока он выбран хотя бы на одной карте."
          onCancel={() => setConfirm(null)}
          onConfirm={removeRoute}
        />
      )}
    </main>
  )
}

function LocationMapPicker({ value, onPick }) {
  const element = useRef(null)
  const map = useRef(null)
  const marker = useRef(null)
  const onPickRef = useRef(onPick)
  const [tileError, setTileError] = useState(false)
  onPickRef.current = onPick

  useEffect(() => {
    const initialLat = value.lat === '' ? NaN : Number(value.lat)
    const initialLon = value.lon === '' ? NaN : Number(value.lon)
    const hasPoint = Number.isFinite(initialLat) && Number.isFinite(initialLon)
    const instance = L.map(element.current, { zoomControl: true, scrollWheelZoom: true })
      .setView(hasPoint ? [initialLat, initialLon] : [20, 0], hasPoint ? 8 : 2)
    map.current = instance
    instance.attributionControl.setPrefix(false)
    const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(instance)
    tiles.on('loading', () => setTileError(false))
    tiles.on('tileerror', () => setTileError(true))
    instance.on('click', (event) => {
      onPickRef.current({ lat: event.latlng.lat, lon: event.latlng.lng })
    })
    const frame = requestAnimationFrame(() => instance.invalidateSize({ animate: false }))
    return () => {
      cancelAnimationFrame(frame)
      instance.remove()
      map.current = null
      marker.current = null
    }
  }, [])

  useEffect(() => {
    const lat = value.lat === '' ? NaN : Number(value.lat)
    const lon = value.lon === '' ? NaN : Number(value.lon)
    if (!map.current || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      marker.current?.remove()
      marker.current = null
      return
    }
    if (marker.current) marker.current.setLatLng([lat, lon])
    else marker.current = L.marker([lat, lon]).addTo(map.current)
    map.current.panTo([lat, lon], { animate: false })
  }, [value.lat, value.lon])

  return (
    <div className="route-manager-map-wrap">
      <div className="route-manager-map" ref={element} aria-label="Выбор координат локации на карте" />
      {tileError && <p className="route-manager-map-error" role="status">Подложка карты не загрузилась. Проверьте соединение и повторите попытку.</p>}
    </div>
  )
}
