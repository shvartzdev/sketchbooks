import { useCallback, useEffect, useMemo, useState } from 'react'
import { listBooks, listPages, uid } from '../lib/db.js'
import { locationUsedInRoutes, routeUsedOnPages, validateRoutes } from '../lib/routes.js'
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

function pointsLabel(count) {
  const mod10 = count % 10
  const mod100 = count % 100
  const word = mod10 === 1 && mod100 !== 11
    ? 'точка'
    : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)
      ? 'точки'
      : 'точек'
  return `${count} ${word}`
}

export default function RouteManager({ prepare = async () => true, folder }) {
  const [saved, setSaved] = useState(null)
  const [draft, setDraft] = useState(null)
  const [pages, setPages] = useState([])
  const [tab, setTab] = useState('routes')
  const [routeId, setRouteId] = useState(null)
  const [locationId, setLocationId] = useState(null)
  const [locationForm, setLocationForm] = useState(null)
  const [locationDraft, setLocationDraft] = useState({ name: '', lat: '', lon: '' })
  const [locationSearch, setLocationSearch] = useState('')
  const [addingLocation, setAddingLocation] = useState(false)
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
      setLocationId((current) => data.locations.some((location) => location.id === current)
        ? current
        : data.locations[0]?.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [folder, prepare])

  useEffect(() => { load() }, [load])

  const selectedRoute = draft?.routes.find((route) => route.id === routeId)
  const selectedLocation = draft?.locations.find((location) => location.id === locationId)
  const visibleLocations = draft?.locations.filter((location) =>
    location.name.toLocaleLowerCase('ru').includes(locationSearch.trim().toLocaleLowerCase('ru')),
  ) || []
  const dirty = saved && draft && JSON.stringify(saved) !== JSON.stringify(draft)
  const routeUsage = useMemo(() => Object.fromEntries(
    (draft?.routes || []).map((route) => [route.id, countRouteUses(pages, route.id)]),
  ), [draft, pages])

  const updateRoute = (id, transform) => {
    setDraft((current) => ({
      ...current,
      routes: current.routes.map((route) => route.id === id ? transform(route) : route),
    }))
    setError('')
    setNotice('')
  }

  const updateLocation = (id, patch) => {
    setDraft((current) => ({
      ...current,
      locations: current.locations.map((location) => location.id === id
        ? { ...location, ...patch }
        : location),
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
      routes: [...current.routes, { id, title: 'Новый маршрут', points: [] }],
    }))
    setRouteId(id)
    setTab('routes')
    setError('')
    setNotice('')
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

  const createLocation = (event) => {
    event.preventDefault()
    const location = {
      id: `location-${uid()}`,
      name: locationDraft.name.trim(),
      lat: Number(locationDraft.lat),
      lon: Number(locationDraft.lon),
    }
    try {
      validateRoutes({ version: 1, locations: [...draft.locations, location], routes: [] })
      setDraft((current) => ({ ...current, locations: [...current.locations, location] }))
      setLocationId(location.id)
      setLocationDraft({ name: '', lat: '', lon: '' })
      setAddingLocation(false)
      setError('')
      setNotice('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const beginEditLocation = (location) => {
    setLocationId(location.id)
    setLocationForm({
      name: location.name,
      lat: String(location.lat),
      lon: String(location.lon),
    })
  }

  const saveLocation = (event) => {
    event.preventDefault()
    if (!selectedLocation || !locationForm) return
    const updated = {
      ...selectedLocation,
      name: locationForm.name.trim(),
      lat: Number(locationForm.lat),
      lon: Number(locationForm.lon),
    }
    try {
      validateRoutes({
        version: 1,
        locations: draft.locations.map((location) => location.id === updated.id ? updated : location),
        routes: [],
      })
      updateLocation(updated.id, updated)
      setLocationForm(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const removeLocation = () => {
    const id = confirm.id
    setConfirm(null)
    if (locationUsedInRoutes(draft, id)) {
      setError('Сначала удалите локацию из всех маршрутов.')
      return
    }
    const remaining = draft.locations.filter((location) => location.id !== id)
    setDraft((current) => ({ ...current, locations: remaining }))
    setLocationId(remaining[0]?.id ?? null)
    setLocationForm(null)
  }

  if (loading) return <p className="muted center">Загружаем маршруты…</p>
  if (!draft) return <div className="route-manager-message" role="alert">{error || 'Маршруты недоступны.'}</div>

  return (
    <main className="route-manager">
      <nav className="route-manager-tabs" aria-label="Маршруты и локации">
        <button type="button" className={tab === 'routes' ? 'is-active' : ''} onClick={() => setTab('routes')}>
          Маршруты · {draft.routes.length}
        </button>
        <button type="button" className={tab === 'locations' ? 'is-active' : ''} onClick={() => setTab('locations')}>
          Локации · {draft.locations.length}
        </button>
      </nav>

      {error && <p className="route-manager-message" role="alert">{error}</p>}
      {notice && <p className="route-manager-message" role="status">{notice}</p>}
      {!usageReady && (
        <p className="route-manager-message" role="status">
          Удаление маршрутов временно недоступно: разрешите чтение привязанной папки, чтобы проверить все карты.
        </p>
      )}

      {tab === 'routes' ? (
        <div className="route-manager-layout">
          <aside className="route-manager-list">
            <button type="button" className="btn btn-primary" onClick={createRoute}>＋ Новый маршрут</button>
            {draft.routes.map((route) => (
              <button type="button" key={route.id}
                className={'route-manager-card' + (route.id === routeId ? ' is-selected' : '')}
                onClick={() => { setRouteId(route.id); setError(''); setNotice('') }}>
                <strong>{route.title}</strong>
                <span>{pointsLabel(route.points.length)}{routeUsage[route.id] ? ` · ${routeUsage[route.id]} карт` : ''}</span>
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
                  onClick={() => setConfirm({ kind: 'route', id: selectedRoute.id, title: selectedRoute.title })}>
                  Удалить маршрут
                </button>
              </div>
              <p className="route-manager-help">
                Порядок точек здесь общий для всех карт, где выбран этот маршрут. Локации можно повторно использовать в других маршрутах.
              </p>
              <ol className="route-manager-points">
                {selectedRoute.points.map((point, index) => {
                  const location = draft.locations.find((item) => item.id === point.locationId)
                  return (
                    <li key={point.id}>
                      <span className="route-manager-order">{index + 1}</span>
                      <span className="route-manager-point-name">
                        <strong>{location?.name || 'Локация не найдена'}</strong>
                        {location && <small>{location.lat.toFixed(4)}, {location.lon.toFixed(4)}</small>}
                      </span>
                      <button type="button" className="link-btn" aria-label={`Переместить точку ${index + 1} выше`}
                        disabled={index === 0} onClick={() => updateRoute(selectedRoute.id, (route) => {
                          const points = [...route.points]
                          ;[points[index - 1], points[index]] = [points[index], points[index - 1]]
                          return { ...route, points }
                        })}>↑</button>
                      <button type="button" className="link-btn" aria-label={`Переместить точку ${index + 1} ниже`}
                        disabled={index === selectedRoute.points.length - 1} onClick={() => updateRoute(selectedRoute.id, (route) => {
                          const points = [...route.points]
                          ;[points[index], points[index + 1]] = [points[index + 1], points[index]]
                          return { ...route, points }
                        })}>↓</button>
                      <button type="button" className="link-btn danger" aria-label={`Убрать ${location?.name || 'локацию'} из маршрута`}
                        disabled={selectedRoute.points.length === 1}
                        title={selectedRoute.points.length === 1 ? 'В маршруте должна остаться хотя бы одна точка' : ''}
                        onClick={() => updateRoute(selectedRoute.id, (route) => ({
                          ...route,
                          points: route.points.filter((item) => item.id !== point.id),
                        }))}>Убрать</button>
                    </li>
                  )
                })}
              </ol>
              {draft.locations.length > 0 ? (
                <div className="route-manager-add-point">
                  <select aria-label="Локация для добавления" value={locationId || ''}
                    onChange={(event) => setLocationId(event.target.value || null)}>
                    <option value="">Выберите локацию</option>
                    {draft.locations.map((location) => (
                      <option key={location.id} value={location.id}>{location.name}</option>
                    ))}
                  </select>
                  <button type="button" className="btn" disabled={!locationId}
                    onClick={() => updateRoute(selectedRoute.id, (route) => ({
                      ...route,
                      points: [...route.points, { id: `point-${uid()}`, locationId }],
                    }))}>＋ Добавить точку</button>
                </div>
              ) : (
                <p className="muted">Сначала добавьте локацию во вкладке «Локации».</p>
              )}
            </section>
          ) : (
            <section className="route-manager-editor route-manager-empty">
              <p>Маршрутов пока нет.</p>
              <button type="button" className="btn btn-primary" onClick={createRoute}>Создать маршрут</button>
            </section>
          )}
        </div>
      ) : (
        <div className="route-manager-layout">
          <aside className="route-manager-list">
            <button type="button" className="btn btn-primary"
              onClick={() => { setAddingLocation(true); setLocationForm(null); setLocationDraft({ name: '', lat: '', lon: '' }) }}>
              ＋ Новая локация
            </button>
            <input type="search" className="route-manager-search" aria-label="Найти локацию"
              placeholder="Найти локацию" value={locationSearch}
              onChange={(event) => setLocationSearch(event.target.value)} />
            {visibleLocations.map((location) => (
              <button type="button" key={location.id}
                className={'route-manager-card' + (location.id === locationId ? ' is-selected' : '')}
                onClick={() => { setLocationId(location.id); setLocationForm(null); setAddingLocation(false); setError('') }}>
                <strong>{location.name}</strong>
                <span>{location.lat.toFixed(4)}, {location.lon.toFixed(4)}</span>
              </button>
            ))}
          </aside>
          <section className="route-manager-editor">
            {addingLocation ? (
              <form className="route-manager-form" onSubmit={createLocation}>
                <h2>Новая локация</h2>
                <LocationFields value={locationDraft} onChange={setLocationDraft} />
                <button type="submit" className="btn btn-primary">Добавить локацию</button>
              </form>
            ) : selectedLocation ? (
              <form className="route-manager-form" onSubmit={saveLocation}>
                <h2>Локация</h2>
                {locationForm ? (
                  <>
                    <LocationFields value={locationForm} onChange={setLocationForm} />
                    <div className="route-manager-actions">
                      <button type="button" className="btn" onClick={() => setLocationForm(null)}>Отмена</button>
                      <button type="submit" className="btn btn-primary">Готово</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="route-manager-help">Изменение названия или координат обновит эту локацию во всех маршрутах.</p>
                    <p><strong>{selectedLocation.name}</strong><br />
                      {selectedLocation.lat.toFixed(6)}, {selectedLocation.lon.toFixed(6)}</p>
                    <div className="route-manager-actions">
                      <button type="button" className="btn" onClick={() => beginEditLocation(selectedLocation)}>Изменить</button>
                      <button type="button" className="btn btn-danger"
                        disabled={locationUsedInRoutes(draft, selectedLocation.id)}
                        title={locationUsedInRoutes(draft, selectedLocation.id) ? 'Локация входит в маршрут' : ''}
                        onClick={() => setConfirm({ kind: 'location', id: selectedLocation.id, title: selectedLocation.name })}>
                        Удалить локацию
                      </button>
                    </div>
                  </>
                )}
              </form>
            ) : <p className="muted">Локаций пока нет.</p>}
          </section>
        </div>
      )}

      <footer className="route-manager-footer">
        <span className="muted small">
          {dirty ? 'Есть несохранённые изменения.' : 'Сохраните маршруты, чтобы обновить общий файл в public/data.'}
        </span>
        <button type="button" className="btn btn-primary" disabled={saving} onClick={save}>
          {saving ? 'Сохраняем…' : dirty ? 'Сохранить изменения' : 'Сохранить маршруты'}
        </button>
      </footer>

      {confirm && (
        <Confirm
          title={`Удалить ${confirm.kind === 'route' ? 'маршрут' : 'локацию'} «${confirm.title}»?`}
          text={confirm.kind === 'location'
            ? 'Удаление доступно только для локации, которая не входит ни в один маршрут.'
            : 'Маршрут нельзя удалить, пока он выбран хотя бы на одной карте.'}
          onCancel={() => setConfirm(null)}
          onConfirm={confirm.kind === 'route' ? removeRoute : removeLocation}
        />
      )}
    </main>
  )
}

function LocationFields({ value, onChange }) {
  const set = (key) => (event) => onChange((current) => ({ ...current, [key]: event.target.value }))
  return (
    <>
      <label>Название
        <input required maxLength={100} value={value.name} onChange={set('name')} />
      </label>
      <div className="route-manager-coordinates">
        <label>Широта
          <input type="number" required step="any" min="-85.051129" max="85.051129"
            value={value.lat} onChange={set('lat')} />
        </label>
        <label>Долгота
          <input type="number" required step="any" min="-180" max="180"
            value={value.lon} onChange={set('lon')} />
        </label>
      </div>
    </>
  )
}
