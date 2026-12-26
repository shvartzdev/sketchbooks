import { useEffect, useRef, useState } from 'react'
import { blobUrl } from '../lib/images.js'
import { cleanBrushStrokes } from '../lib/imageBlur.js'

const clamp = (value) => Math.max(0, Math.min(1, value))
const INITIAL_BRUSH_SIZE = 22

function strokePath(stroke) {
  if (stroke.points.length === 1) return null
  return stroke.points.map((point, index) =>
    `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' ')
}

export default function ImageBlurDialog({ image, onApply, onCancel }) {
  const frame = useRef(null)
  const imageElement = useRef(null)
  const gesture = useRef(null)
  const [strokes, setStrokes] = useState([])
  const [activeStroke, setActiveStroke] = useState(null)
  const [brushSize, setBrushSize] = useState(INITIAL_BRUSH_SIZE)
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
    const element = imageElement.current
    const x = clamp((event.clientX - bounds.left) / bounds.width)
    const y = clamp((event.clientY - bounds.top) / bounds.height)
    return {
      x: x * element.naturalWidth,
      y: y * element.naturalHeight,
    }
  }

  const finish = async (event) => {
    const active = gesture.current
    if (!active || active.pointerId !== event.pointerId) return
    const finalPoint = point(event)
    const nextStroke = {
      ...active.stroke,
      points: [...active.stroke.points, finalPoint],
    }
    gesture.current = null
    setActiveStroke(null)
    const nextStrokes = [...strokes, nextStroke]
    setStrokes(nextStrokes)
    setPreview(null)
    setBusy(true)
    setError('')
    try {
      setPreview(await cleanBrushStrokes(image.blob, nextStrokes))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const start = (event) => {
    if (busy || event.button !== 0 || !imageElement.current?.naturalWidth) return
    event.preventDefault()
    const bounds = frame.current.getBoundingClientRect()
    const element = imageElement.current
    const origin = point(event)
    const stroke = {
      points: [origin],
      width: brushSize * element.naturalWidth / bounds.width,
    }
    gesture.current = { pointerId: event.pointerId, stroke }
    setActiveStroke(stroke)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const move = (event) => {
    const active = gesture.current
    if (!active || active.pointerId !== event.pointerId) return
    event.preventDefault()
    const nextStroke = { ...active.stroke, points: [...active.stroke.points, point(event)] }
    gesture.current = { ...active, stroke: nextStroke }
    setActiveStroke(nextStroke)
  }

  const cancelStroke = (event) => {
    if (gesture.current?.pointerId !== event.pointerId) return
    gesture.current = null
    setActiveStroke(null)
  }

  const updateStrokes = async (nextStrokes) => {
    setStrokes(nextStrokes)
    setPreview(null)
    setError('')
    if (!nextStrokes.length) return
    setBusy(true)
    try {
      setPreview(await cleanBrushStrokes(image.blob, nextStrokes))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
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
  const naturalWidth = imageElement.current?.naturalWidth || image.iw || 1
  const naturalHeight = imageElement.current?.naturalHeight || image.ih || 1
  const visibleStrokes = activeStroke
    ? [activeStroke]
    : (!busy && !preview && !error ? strokes : [])

  return (
    <div className="scrim image-blur-scrim" role="presentation"
      onPointerDown={(event) => event.target === event.currentTarget && !busy && onCancel()}>
      <section className="dialog image-blur-dialog" role="dialog" aria-modal="true" aria-labelledby="image-blur-title">
        <h2 id="image-blur-title">Очистить личный текст</h2>
        <p className="muted small">
          Проводи кистью по записям. Штрихи под мазком заменятся оттенком фона, взятым рядом;
          остальная часть может немного измениться из-за повторного сжатия JPEG.
          Проверь, что текст нельзя прочитать. Для сохранения необходима подключённая папка
          проекта с разрешением на запись.
        </p>
        <p className="danger-text small">
          Если исходник уже был закоммичен, прежняя версия останется в истории Git. Скрывай записи до первого коммита.
        </p>
        <div className="image-blur-controls">
          <label className="image-blur-brush-size">
            Кисть: {brushSize} px
            <input type="range" min="8" max="42" step="2" value={brushSize}
              disabled={busy} onChange={(event) => setBrushSize(Number(event.target.value))} />
          </label>
          <button type="button" className="btn" disabled={busy || !strokes.length}
            onClick={() => updateStrokes(strokes.slice(0, -1))}>Отменить мазок</button>
          <button type="button" className="btn" disabled={busy || !strokes.length}
            onClick={() => updateStrokes([])}>Очистить</button>
        </div>
        <div className="image-blur-scroll">
          <div className="image-blur-frame" ref={frame}
            onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancelStroke}>
            <img ref={imageElement} src={imageUrl} alt="" draggable={false} />
            {visibleStrokes.length > 0 && (
              <svg className="image-blur-brush-overlay"
                viewBox={`0 0 ${naturalWidth} ${naturalHeight}`} aria-hidden="true">
                {visibleStrokes.map((stroke, index) => {
                  const path = strokePath(stroke)
                  return path
                    ? <path key={index} d={path} strokeWidth={stroke.width} />
                    : <circle key={index} cx={stroke.points[0].x} cy={stroke.points[0].y}
                      r={stroke.width / 2} />
                })}
              </svg>
            )}
          </div>
        </div>
        {busy && <p className="muted small" role="status">Обрабатываем изображение…</p>}
        {error && <p className="danger-text small" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>Отмена</button>
          <button type="button" className="btn btn-primary"
            disabled={busy || !preview || !strokes.length} onClick={apply}>
            Записать очищенную версию в исходник
          </button>
        </div>
      </section>
    </div>
  )
}
