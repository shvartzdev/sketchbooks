import { useEffect } from 'react'
import { blobUrl } from '../lib/images.js'

export default function PhotoZoom({ item, onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  return (
    <div
      className="zoom photo-zoom"
      role="dialog"
      aria-modal="true"
      aria-label="Просмотр фотографии"
      onClick={onClose}
    >
      <img
        className="photo-zoom-img"
        src={blobUrl(item.blob || item.thumb)}
        alt="Фотография"
        draggable={false}
        onClick={(e) => e.stopPropagation()}
      />
      <div className="zoom-bar" onClick={(e) => e.stopPropagation()}>
        <button className="btn" onClick={onClose}>
          Закрыть
        </button>
      </div>
    </div>
  )
}
