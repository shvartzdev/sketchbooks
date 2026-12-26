import { useEffect, useRef, useState } from 'react'
import ItemView from './ItemView.jsx'
import { clampCrop, getCrop, imageAspect } from '../lib/crop.js'
import { angleTo, normalizeAngle, toLocalDelta } from '../lib/geometry.js'
import { resizeImage, scaleImage, showFullImage, snapPreview } from '../lib/spreadImages.js'
import { makeThumb } from '../lib/images.js'
import { uid } from '../lib/db.js'
import { Confirm } from './Dialog.jsx'
import ImageBlurDialog from './ImageBlurDialog.jsx'

export default function SpreadImages({ drafts, pages, aspect, width, height, onSave, onError, onDeselect }) {
  const [selected, setSelected] = useState(null)
  const [cropMode, setCropMode] = useState(false)
  const [working, setWorking] = useState(null)
  const [saving, setSaving] = useState(false)
  const [blurOpen, setBlurOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const gesture = useRef(null)
  const current = useRef(null)
  const layer = useRef(null)
  const known = useRef(new Set())
  const active = drafts.find((item) => item.id === selected)
  const image = working || active
  const preview = working && gesture.current?.moved && !gesture.current.crop && !gesture.current.corner
    ? snapPreview(working, aspect, pages.map((page) => page.side))
    : null
  current.current = image

  useEffect(() => {
    const added = drafts.findLast((item) => !known.current.has(item.id))
    known.current = new Set(drafts.map((item) => item.id))
    if (added) {
      setSelected(added.id)
      setCropMode(false)
    }
    if (!added && selected && !drafts.some((item) => item.id === selected)) {
      setSelected(null)
      setCropMode(false)
      setWorking(null)
    }
  }, [drafts, selected])

  const persist = async (value, target = null, remove = false, front = false, preserve = false) => {
    setSaving(true)
    try {
      await onSave(value, target, remove, front, preserve)
      setWorking(null)
      if (remove) {
        setSelected(null)
        setCropMode(false)
      }
    } catch (error) {
      onError(error)
    } finally {
      setSaving(false)
    }
  }

  const start = (event, item, corner = null) => {
    if (saving || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    setSelected(item.id)
    if (selected !== item.id) setCropMode(false)
    setWorking(item)
    const rect = layer.current.getBoundingClientRect()
    const x = (event.clientX - rect.left) / (rect.width / 2)
    const y = (event.clientY - rect.top) / rect.height
    gesture.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, item, rect, moved: false,
      crop: selected === item.id && cropMode, corner,
      angle: angleTo(item.x + item.w / 2, item.y + item.h / 2, x, y, aspect) }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const move = (event) => {
    const g = gesture.current
    if (!g || g.pointerId !== event.pointerId) return
    event.stopPropagation()
    if (Math.abs(event.clientX - g.x) < 2 && Math.abs(event.clientY - g.y) < 2 && !g.moved) return
    g.moved = true
    const dx = (event.clientX - g.x) / (g.rect.width / 2)
    const dy = (event.clientY - g.y) / g.rect.height
    let value
    if (g.corner === 'rotate') {
      const x = (event.clientX - g.rect.left) / (g.rect.width / 2)
      const y = (event.clientY - g.rect.top) / g.rect.height
      let angle = (g.item.rot || 0) + angleTo(g.item.x + g.item.w / 2, g.item.y + g.item.h / 2, x, y, aspect) - g.angle
      if (event.shiftKey) angle = Math.round(angle / 15) * 15
      value = { ...g.item, rot: Math.round(normalizeAngle(angle) * 10) / 10 }
    } else if (g.corner) {
      value = resizeImage(g.item, g.corner, dx, dy, aspect)
    } else if (g.crop) {
      const local = toLocalDelta(dx, dy, g.item.rot, aspect)
      const crop = getCrop(g.item)
      value = { ...g.item, crop: clampCrop({
        ...crop, x: crop.x - local.dx / g.item.w * crop.w, y: crop.y - local.dy / g.item.h * crop.h,
      }, g.item, aspect, imageAspect(g.item)) }
    } else {
      value = { ...g.item, x: g.item.x + dx, y: g.item.y + dy }
    }
    current.current = value
    setWorking(value)
  }

  const end = (event) => {
    const g = gesture.current
    if (!g || g.pointerId !== event.pointerId) return
    event.stopPropagation()
    gesture.current = null
    if (!g.moved || event.type === 'pointercancel') {
      setWorking(null)
      return
    }
    const value = current.current
    const result = g.crop || g.corner ? null : snapPreview(value, aspect, pages.map((page) => page.side))
    persist(result ? result.image : value, result?.side ?? null, false, false, g.crop || !!g.corner)
  }

  const rotate = (delta) => {
    if (!image) return
    const value = { ...image, rot: normalizeAngle((image.rot || 0) + delta) }
    setWorking(value)
    persist(value, null, false, false, true)
  }

  const scale = (factor) => {
    if (!image) return
    const value = scaleImage(image, factor)
    setWorking(value)
    persist(value, null, false, false, true)
  }

  const applyBlur = async (blob) => {
    if (!image) return
    setSaving(true)
    try {
      const { thumb, w, h } = await makeThumb(blob)
      await onSave({ ...image, blob, thumb, iw: w, ih: h, assetVersion: uid() },
        null, false, false, true, true)
      setWorking(null)
    } catch (error) {
      onError(error)
      throw error
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="spread-images" ref={layer} style={{ width, height }} data-no-drag
      onClick={(event) => event.stopPropagation()}>
      {drafts.map((draft) => {
        const item = draft.id === selected && working ? working : draft
        return (
          <div key={item.id} className={'spread-image' + (item.id === selected ? ' is-selected' : '') +
            (item.id === selected && preview ? ' is-previewed' : '')}
            style={{ left: `${item.x * 50}%`, top: `${item.y * 100}%`, width: `${item.w * 50}%`,
              height: `${item.h * 100}%`, transform: `rotate(${item.rot || 0}deg)` }}
            onPointerDown={(event) => start(event, item)} onPointerMove={move}
            onPointerUp={end} onPointerCancel={end}>
            <div className="spread-image-clip"><ItemView item={item} /></div>
            {item.id === selected && ['nw', 'ne', 'sw', 'se', 'rotate'].map((corner) => (
              <span key={corner} className={'handle handle-' + corner}
                title={corner === 'rotate' ? 'Повернуть (Shift — по 15°)' : undefined}
                onPointerDown={(event) => start(event, item, corner)} />
            ))}
          </div>
        )
      })}
      {preview && (
        <div className="spread-image-preview" style={{ left: `${preview.side * 50}%` }} aria-label="Предпросмотр на странице">
          <div className="spread-image-preview-frame"
            style={{ left: `${preview.image.x * 100}%`, top: `${preview.image.y * 100}%`,
              width: `${preview.image.w * 100}%`, height: `${preview.image.h * 100}%`,
              transform: `rotate(${preview.image.rot || 0}deg)` }}>
            <ItemView item={preview.image} />
          </div>
        </div>
      )}
      {image && (
        <div className="spread-image-toolbar" data-no-drag onPointerDown={(event) => event.stopPropagation()}>
          <button type="button" className="btn" disabled={saving} onClick={() => rotate(-90)} aria-label="Повернуть влево">⟲</button>
          <button type="button" className="btn" disabled={saving} onClick={() => rotate(90)} aria-label="Повернуть вправо">⟳</button>
          <button type="button" className={'btn' + (cropMode ? ' btn-on' : '')} disabled={saving}
            onClick={() => setCropMode(!cropMode)}>Кадрировать</button>
          {cropMode && <>
            <button type="button" className="btn" disabled={saving} onClick={() => scale(1 / 1.15)} aria-label="Уменьшить изображение">−</button>
            <button type="button" className="btn" disabled={saving} onClick={() => scale(1.15)} aria-label="Увеличить изображение">+</button>
            <button type="button" className="btn" disabled={saving} onClick={() => {
              const value = showFullImage(image, aspect)
              setWorking(value)
              persist(value, null, false, false, true)
            }}>Весь снимок</button>
          </>}
          <button type="button" className="btn" disabled={saving}
            onClick={() => persist(image, null, false, true, true)}>На передний план</button>
          <button type="button" className="btn" disabled={saving || !(image.blob instanceof Blob)}
            onClick={() => setBlurOpen(true)}>Очистить текст</button>
          <button type="button" className="btn btn-danger" disabled={saving}
            onClick={() => setConfirmDelete(true)}>Убрать</button>
          <button type="button" className="btn" disabled={saving} onClick={() => {
            setSelected(null)
            setWorking(null)
            setCropMode(false)
            onDeselect()
          }}>Готово</button>
          <span>{cropMode ? 'Двигайте изображение внутри кадра' : 'Тяните за углы или перетащите на страницу'}</span>
        </div>
      )}
      {blurOpen && image && (
        <ImageBlurDialog image={image} onApply={applyBlur} onCancel={() => setBlurOpen(false)} />
      )}
      {confirmDelete && <Confirm title="Убрать изображение?" text="Изображение исчезнет с разворота."
        onCancel={() => setConfirmDelete(false)} onConfirm={() => { setConfirmDelete(false); persist(image, null, true) }} />}
    </div>
  )
}
