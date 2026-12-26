import { useEffect, useRef, useState } from 'react'
import { blobUrl } from '../lib/images.js'
import { blurImageRegions } from '../lib/imageBlur.js'

const clamp = (value) => Math.max(0, Math.min(1, value))

export default function ImageBlurDialog({ image, onApply, onCancel }) {
  const frame = useRef(null)
  const gesture = useRef(null)
  const [selection, setSelection] = useState(null)
  const [regions, setRegions] = useState([])
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [busy, onCancel])

  const point = (event) => {
    const bounds = frame.current.getBoundingClientRect()
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width),
      y: clamp((event.clientY - bounds.top) / bounds.height),
    }
  }

  const updateSelection = (start, end) => ({
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    w: Math.abs(start.x - end.x),
    h: Math.abs(start.y - end.y),
  })

  const start = (event) => {
    if (busy || event.button !== 0) return
    event.preventDefault()
    const origin = point(event)
    gesture.current = { pointerId: event.pointerId, origin }
    setError('')
    setSelection({ x: origin.x, y: origin.y, w: 0, h: 0 })
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const move = (event) => {
    const active = gesture.current
    if (!active || active.pointerId !== event.pointerId) return
    event.preventDefault()
    setSelection(updateSelection(active.origin, point(event)))
  }

  const finish = async (event) => {
    const active = gesture.current
    if (!active || active.pointerId !== event.pointerId) return
    gesture.current = null
    const region = updateSelection(active.origin, point(event))
    setSelection(region)
    const bounds = frame.current.getBoundingClientRect()
    if (region.w * bounds.width < 6 || region.h * bounds.height < 6) {
      setError('Выдели область с текстом и небольшими полями вокруг.')
      return
    }

    const nextRegions = [...regions, region]
    setRegions(nextRegions)
    setSelection(null)
    setPreview(null)
    setBusy(true)
    setError('')
    try {
      setPreview(await blurImageRegions(image.blob, nextRegions))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const cancelSelection = (event) => {
    if (gesture.current?.pointerId !== event.pointerId) return
    gesture.current = null
    setSelection(null)
  }

  const apply = async () => {
    if (!preview || busy) return
    setBusy(true)
    setError('')
    try {
      await onApply(preview)
      onCancel()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const imageUrl = blobUrl(preview || image.blob)
  return (
    <div className="scrim image-blur-scrim" role="presentation"
      onPointerDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <section className="dialog image-blur-dialog" role="dialog" aria-modal="true" aria-labelledby="image-blur-title">
        <h2 id="image-blur-title">Размыть личный текст</h2>
        <p className="muted small">
          Выдели каждую область с текстом отдельной рамкой; для длинной записи добавь несколько.
          Внутри рамки слова должны стать нечитаемыми, а вне рамок изображение не изменится.
          Сохранённая версия заменит исходник и миниатюру в подключённой папке проекта при синхронизации;
          без неё останется в рабочей копии приложения.
        </p>
        <p className="danger-text small">
          Если исходник уже был закоммичен, прежняя версия останется в истории Git. Размывай до первого коммита.
        </p>
        <div className="image-blur-scroll">
          <div className="image-blur-frame" ref={frame}
            onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancelSelection}>
            <img src={imageUrl} alt="" draggable={false} />
            {regions.map((region, index) => (
              <div key={index} className="image-blur-selection is-previewed"
                style={{ left: `${region.x * 100}%`, top: `${region.y * 100}%`,
                  width: `${region.w * 100}%`, height: `${region.h * 100}%` }} />
            ))}
            {selection && (
              <div className="image-blur-selection"
                style={{ left: `${selection.x * 100}%`, top: `${selection.y * 100}%`,
                  width: `${selection.w * 100}%`, height: `${selection.h * 100}%` }} />
            )}
          </div>
        </div>
        {regions.length > 0 && (
          <button type="button" className="btn" disabled={busy} onClick={() => {
            setRegions([])
            setSelection(null)
            setPreview(null)
            setError('')
          }}>Очистить выделения</button>
        )}
        {busy && <p className="muted small" role="status">Обрабатываем изображение…</p>}
        {error && <p className="danger-text small" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>Отмена</button>
          <button type="button" className="btn btn-primary"
            disabled={busy || !preview || !regions.length} onClick={apply}>
            Записать блюр в исходник
          </button>
        </div>
      </section>
    </div>
  )
}
