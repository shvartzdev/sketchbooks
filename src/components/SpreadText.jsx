import { useRef, useState } from 'react'
import { TextBlock } from './PageContent.jsx'
import { Confirm } from './Dialog.jsx'
import { angleTo, normalizeAngle, toLocalDelta, toPageDelta } from '../lib/geometry.js'

const INKS = ['#2a241c', '#000000', '#7b4b3a', '#8a7a52', '#f4f1ea']

export default function SpreadText({ item, page, pages, aspect, width, height, initiallyEditing, onSave, onClose, onError }) {
  const [value, setValue] = useState({ ...item, x: item.x + page.side })
  const [editing, setEditing] = useState(initiallyEditing)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const current = useRef(value)
  const gesture = useRef(null)
  const layer = useRef(null)
  const queue = useRef(Promise.resolve())
  const pending = useRef(0)
  const handlers = useRef({ onSave, onError })
  handlers.current = { onSave, onError }
  const unavailable = saving || !!failed

  const persist = (next, side = page.side, remove = false, front = false) => {
    const target = pages.find((entry) => entry.side === side)
    if (!target) {
      onError(new Error('Страница текста не найдена.'))
      return
    }
    const local = { ...next, x: next.x - side }
    pending.current++
    setSaving(true)
    queue.current = queue.current
      .then(() => handlers.current.onSave(local, target.id, remove, front))
      .then(() => setFailed(null))
      .catch((error) => {
        setFailed({ next, side, remove, front })
        handlers.current.onError(error)
      })
      .finally(() => {
        pending.current--
        if (!pending.current) setSaving(false)
      })
  }

  const change = (patch, save = true) => {
    const next = { ...current.current, ...patch }
    current.current = next
    setValue(next)
    if (save) persist(next)
  }

  const start = (event, corner = null) => {
    if (saving || failed || editing || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const rect = layer.current.getBoundingClientRect()
    const item = current.current
    const x = (event.clientX - rect.left) / (rect.width / 2)
    const y = (event.clientY - rect.top) / rect.height
    gesture.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY, rect, item, corner, moved: false,
      angle: angleTo(item.x + item.w / 2, item.y + item.h / 2, x, y, aspect),
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const move = (event) => {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    event.stopPropagation()
    if (!g.moved && Math.abs(event.clientX - g.x) < 2 && Math.abs(event.clientY - g.y) < 2) return
    g.moved = true
    const dx = (event.clientX - g.x) / (g.rect.width / 2)
    const dy = (event.clientY - g.y) / g.rect.height
    let next
    if (g.corner === 'rotate') {
      const x = (event.clientX - g.rect.left) / (g.rect.width / 2)
      const y = (event.clientY - g.rect.top) / g.rect.height
      let angle = (g.item.rot || 0) + angleTo(g.item.x + g.item.w / 2, g.item.y + g.item.h / 2, x, y, aspect) - g.angle
      if (event.shiftKey) angle = Math.round(angle / 15) * 15
      next = { ...g.item, rot: Math.round(normalizeAngle(angle) * 10) / 10 }
    } else if (g.corner) {
      const local = toLocalDelta(dx, dy, g.item.rot, aspect)
      const east = g.corner.includes('e')
      const south = g.corner.includes('s')
      const w = Math.max(0.05, g.item.w + (east ? local.dx : -local.dx))
      const h = Math.max(0.05, g.item.h + (south ? local.dy : -local.dy))
      const offset = toPageDelta((east ? 1 : -1) * (w - g.item.w) / 2,
        (south ? 1 : -1) * (h - g.item.h) / 2, g.item.rot, aspect)
      next = { ...g.item, w, h, x: g.item.x + (g.item.w - w) / 2 + offset.dx,
        y: g.item.y + (g.item.h - h) / 2 + offset.dy }
    } else {
      next = { ...g.item, x: g.item.x + dx, y: g.item.y + dy }
    }
    current.current = next
    setValue(next)
  }

  const end = (event) => {
    const g = gesture.current
    if (!g || g.id !== event.pointerId) return
    event.stopPropagation()
    gesture.current = null
    if (!g.moved || event.type === 'pointercancel') {
      current.current = g.item
      setValue(g.item)
      return
    }
    let next = current.current
    const center = next.x + next.w / 2
    const target = !g.corner && pages.find((entry) => center >= entry.side && center <= entry.side + 1)
    const side = target?.side ?? page.side
    if (!g.corner) {
      next = { ...next,
        x: Math.max(side - next.w / 2, Math.min(side + 1 - next.w / 2, next.x)),
        y: Math.max(-next.h / 2, Math.min(1 - next.h / 2, next.y)) }
      current.current = next
      setValue(next)
    }
    persist(next, side)
  }

  return (
    <div className="spread-images" ref={layer} style={{ width, height }} data-no-drag onClick={(event) => event.stopPropagation()}>
      <div className="spread-image is-selected spread-text"
        style={{ left: `${value.x * 50}%`, top: `${value.y * 100}%`, width: `${value.w * 50}%`,
          height: `${value.h * 100}%`, transform: `rotate(${value.rot || 0}deg)` }}
        onPointerDown={(event) => start(event)} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
        onDoubleClick={() => setEditing(true)}>
        <div className="edit-clip">
          {editing ? (
            <textarea className={'edit-text page-text-' + (value.font || 'serif')} aria-label="Текст на развороте"
              value={value.text} autoFocus style={{ fontSize: `${(value.size ?? 0.05) * height}px`,
                textAlign: value.align || 'center', color: value.color, fontWeight: value.weight || 400 }}
              onChange={(event) => change({ text: event.target.value })} onBlur={() => setEditing(false)}
              onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} />
          ) : <TextBlock item={value} fontSize={(value.size ?? 0.05) * height} />}
        </div>
        {!editing && ['nw', 'ne', 'sw', 'se', 'rotate'].map((corner) => (
          <span key={corner} className={'handle handle-' + corner} onPointerDown={(event) => start(event, corner)} />
        ))}
      </div>
      <div className={'spread-image-toolbar spread-text-toolbar' + (value.y + value.h / 2 > 0.6 ? ' is-top' : '')}
        data-no-drag onPointerDown={(event) => event.stopPropagation()}>
        <button type="button" className="btn" disabled={unavailable} onClick={() => setEditing(true)}>Изменить текст</button>
        <button type="button" className="btn" disabled={unavailable} title="Мельче"
          onClick={() => change({ size: Math.max(0.02, Math.round(((value.size ?? 0.05) - 0.005) * 1000) / 1000) })}>А−</button>
        <button type="button" className="btn" disabled={unavailable} title="Крупнее"
          onClick={() => change({ size: Math.min(0.22, Math.round(((value.size ?? 0.05) + 0.005) * 1000) / 1000) })}>А+</button>
        <button type="button" className="btn" disabled={unavailable}
          onClick={() => change({ font: value.font === 'sans' ? 'serif' : 'sans' })}>{value.font === 'sans' ? 'Гротеск' : 'Антиква'}</button>
        <button type="button" className={'btn' + ((value.weight || 400) >= 600 ? ' btn-on' : '')} disabled={unavailable}
          onClick={() => change({ weight: (value.weight || 400) >= 600 ? 400 : 600 })} title="Полужирный"><b>Ж</b></button>
        {[['left', '⟵', 'По левому краю'], ['center', '⟷', 'По центру'], ['right', '⟶', 'По правому краю']].map(([align, sign, title]) => (
          <button key={align} type="button" className={'btn' + ((value.align || 'center') === align ? ' btn-on' : '')}
            disabled={unavailable} title={title} onClick={() => change({ align })}>{sign}</button>
        ))}
        <span className="ink-row">
          {INKS.map((color) => <button key={color} type="button" className={'ink' + (value.color === color ? ' ink-on' : '')}
            disabled={unavailable} style={{ background: color }} onClick={() => change({ color })} title={`Цвет ${color}`} />)}
        </span>
        <button type="button" className="btn" disabled={unavailable} title="По центру страницы по горизонтали"
          onClick={() => change({ x: page.side + (1 - value.w) / 2 })}>↔ по центру</button>
        <button type="button" className="btn" disabled={unavailable} title="По центру страницы по вертикали"
          onClick={() => change({ y: (1 - value.h) / 2 })}>↕ по центру</button>
        <button type="button" className="btn" disabled={unavailable} aria-label="Повернуть влево"
          onClick={() => change({ rot: normalizeAngle((value.rot || 0) - 90) })}>⟲</button>
        <button type="button" className="btn" disabled={unavailable} aria-label="Повернуть вправо"
          onClick={() => change({ rot: normalizeAngle((value.rot || 0) + 90) })}>⟳</button>
        <button type="button" className="btn" disabled={unavailable}
          onClick={() => persist(current.current, page.side, false, true)}>На передний план</button>
        <button type="button" className="btn btn-danger" disabled={unavailable} onClick={() => setConfirmDelete(true)}>Убрать</button>
        {failed && <button type="button" className="btn" disabled={saving}
          onClick={() => persist(failed.next, failed.side, failed.remove, failed.front)}>Повторить сохранение</button>}
        <button type="button" className="btn" disabled={unavailable} onClick={onClose}>Готово</button>
      </div>
      {confirmDelete && <Confirm title="Убрать текст?" text="Текст исчезнет со страницы."
        onCancel={() => setConfirmDelete(false)} onConfirm={() => { setConfirmDelete(false); persist(current.current, page.side, true) }} />}
    </div>
  )
}
