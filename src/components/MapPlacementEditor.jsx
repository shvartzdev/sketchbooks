import { useEffect, useRef, useState } from 'react'
import PageContent from './PageContent.jsx'
import { MapCanvas } from './MapPage.jsx'
import { mapPageError, mapStopIndex } from '../lib/mapPages.js'
import { loadRoutesData } from '../lib/routeStore.js'
import { Confirm } from './Dialog.jsx'

export default function MapPlacementEditor({ placement, pages, aspect, onSave, onClose }) {
  const [value, setValue] = useState(placement.value)
  const [route, setRoute] = useState({ loading: false, error: '', stops: [] })
  const [routes, setRoutes] = useState([])
  const [routesLoading, setRoutesLoading] = useState(true)
  const [routesError, setRoutesError] = useState('')
  const [fitRequest, setFitRequest] = useState(0)
  const [reloadRequest, setReloadRequest] = useState(0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const spreadRef = useRef(null)
  const gesture = useRef(null)
  const singleSide = placement.pages.length === 1 ? placement.pages[0].side : null
  const minX = singleSide == null ? 0 : singleSide / 2
  const maxX = singleSide == null ? 1 : (singleSide + 1) / 2

  useEffect(() => {
    let active = true
    loadRoutesData().then((data) => {
      if (active) setRoutes(data.routes)
    }).catch((err) => {
      if (active) setRoutesError(err instanceof Error ? err.message : String(err))
    }).finally(() => {
      if (active) setRoutesLoading(false)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape' && !confirmDelete) {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [confirmDelete, onClose])

  const save = async (locked = value.locked, remove = false) => {
    setSaving(true)
    setError('')
    try {
      await onSave(remove ? null : { ...value, locked })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const start = (event, corner = null) => {
    if (value.locked) return
    event.preventDefault()
    event.stopPropagation()
    const rect = spreadRef.current.getBoundingClientRect()
    gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, rect, frame: value.frame, corner }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const move = (event) => {
    const g = gesture.current
    if (!g || g.pointerId !== event.pointerId) return
    const dx = (event.clientX - g.x) / g.rect.width
    const dy = (event.clientY - g.y) / g.rect.height
    const f = g.frame
    let frame
    if (!g.corner) {
      frame = { ...f, x: Math.max(minX, Math.min(maxX - f.w, f.x + dx)), y: Math.max(0, Math.min(1 - f.h, f.y + dy)) }
    } else {
      const east = g.corner.includes('e')
      const south = g.corner.includes('s')
      const left = east ? f.x : Math.max(minX, Math.min(f.x + f.w - 0.04, f.x + dx))
      const right = east ? Math.min(maxX, Math.max(f.x + 0.04, f.x + f.w + dx)) : f.x + f.w
      const top = south ? f.y : Math.max(0, Math.min(f.y + f.h - 0.04, f.y + dy))
      const bottom = south ? Math.min(1, Math.max(f.y + 0.04, f.y + f.h + dy)) : f.y + f.h
      frame = { x: left, y: top, w: right - left, h: bottom - top }
    }
    setValue((current) => ({ ...current, frame }))
  }
  const end = (event) => {
    if (gesture.current?.pointerId === event.pointerId) gesture.current = null
  }

  const invalid = mapPageError(value.map)
  const stopIndex = mapStopIndex(value.map, route.stops)
  const cannotSave = saving || !!invalid || routesLoading || !!routesError || route.loading || !!route.error ||
    (value.map.routeId && !route.stops[stopIndex])
  return (
    <div className="map-placement-editor" role="dialog" aria-modal="true" aria-label="Карта на развороте" data-no-drag>
      <div className="map-placement-panel">
        <header className="map-placement-toolbar">
          <strong>Карта на развороте</strong>
          <label>Маршрут
            <select value={value.map.routeId || ''} disabled={value.locked} onChange={(event) => {
              const routeId = event.target.value || null
              setValue((current) => ({ ...current, map: { ...current.map, routeId, stop: 0, stopId: null } }))
              if (routeId) setFitRequest((current) => current + 1)
            }}>
              <option value="">Без маршрута</option>
              {routes.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>
          {value.map.routeId && (
            <label>Поезд
              <select value={stopIndex} disabled={value.locked || route.loading || !!route.error} onChange={(event) => {
                const index = Number(event.target.value)
                setValue((current) => ({ ...current, map: { ...current.map, stop: index, stopId: route.stops[index].id } }))
              }}>
                {route.stops.map((stop, index) => <option key={stop.n} value={index}>{stop.name}</option>)}
              </select>
            </label>
          )}
          <button type="button" className="btn map-placement-lock"
            title={value.locked ? 'Разблокировать карту' : 'Заблокировать карту'}
            aria-label={value.locked ? 'Разблокировать карту' : 'Заблокировать карту'}
            disabled={saving || (!value.locked && cannotSave)}
            onClick={() => value.locked ? setValue((current) => ({ ...current, locked: false })) : save(true)}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="5" y="10" width="14" height="11" rx="2" />
              <path d={value.locked ? 'M8 10V7a4 4 0 0 1 8 0v3' : 'M8 10V7a4 4 0 0 1 8 0'} />
              <path d="M12 14v3" />
            </svg>
          </button>
          {placement.existing && <button type="button" className="btn btn-danger" disabled={saving || value.locked} onClick={() => setConfirmDelete(true)}>Удалить карту</button>}
          <button type="button" className="btn" disabled={saving} onClick={onClose}>Отмена</button>
          <button type="button" className="btn btn-primary" disabled={cannotSave} onClick={() => save()}>Готово</button>
        </header>
        <p className="map-placement-hint">
          {value.locked ? 'Карта заблокирована. Нажмите на замок, чтобы изменить её.' :
            'Двигайте карту внутри рамки, масштабируйте колёсиком или кнопками +/−. Рамку двигайте за ручку и растягивайте за углы.'}
          {singleSide != null && ' Для карты на весь разворот нужна вторая страница.'}
        </p>
        {(error || route.error || routesError || invalid) && (
          <div className="map-page-editor-error" role="alert">
            {error || route.error || routesError || invalid}
            {route.error && <button type="button" className="btn" onClick={() => setReloadRequest((current) => current + 1)}>Повторить</button>}
          </div>
        )}
        <div className="map-placement-spread" ref={spreadRef}
          style={{ aspectRatio: String(aspect * 2), width: `min(100%, calc(${200 * aspect}dvh - ${320 * aspect}px))` }}
          onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
          {[0, 1].map((side) => {
            const pageRef = placement.pages.find((entry) => entry.side === side)
            const page = pages.find((item) => item.id === pageRef?.id)
            return (
              <div className="map-placement-page" key={side} style={{ left: `${side * 50}%` }}>
                {page && <PageContent page={{ ...page, map: page.id === placement.legacyPageId ? null : page.map,
                  items: (page.items || []).filter((item) => item.groupId !== placement.groupId) }} showNumber={false} />}
              </div>
            )
          })}
          <div className={'map-placement-frame' + (value.locked ? ' is-locked' : '')}
            style={{ left: `${value.frame.x * 100}%`, top: `${value.frame.y * 100}%`, width: `${value.frame.w * 100}%`, height: `${value.frame.h * 100}%` }}
            onPointerDown={(event) => { if (event.target === event.currentTarget) start(event) }}>
            <MapCanvas config={value.map} interactive={!value.locked}
              fitRequest={fitRequest} reloadRequest={reloadRequest} onRouteState={setRoute}
              onViewChange={(mapView) => setValue((current) => ({ ...current, map: { ...current.map, ...mapView } }))} />
            {!value.locked && <button type="button" className="map-placement-move" aria-label="Переместить рамку"
              onPointerDown={(event) => start(event)}>⋮⋮</button>}
            {!value.locked && ['nw', 'ne', 'sw', 'se'].map((corner) => (
              <span key={corner} className={'handle handle-' + corner} onPointerDown={(event) => start(event, corner)} />
            ))}
          </div>
          {confirmDelete && <Confirm title="Удалить карту?" text="Карта исчезнет с обеих страниц разворота."
            onCancel={() => setConfirmDelete(false)} onConfirm={() => { setConfirmDelete(false); save(false, true) }} />}
        </div>
      </div>
    </div>
  )
}
