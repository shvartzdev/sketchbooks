import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getMeta, setMeta, uid, updateBook, updatePage } from '../lib/db.js'
import { slugify } from '../lib/exchange.js'
import { syncBook } from '../lib/folder.js'
import { readLocalVideo, storeLocalVideo } from '../lib/localVideos.js'
import './LocalVideo.css'

const FOLDER_KEY = 'localVideoFolder'

async function permission(handle) {
  return handle.queryPermission({ mode: 'readwrite' })
}

export default function LocalVideo({ book, pages, width, height, open, onOpen, onClose, onBookChange, onChange }) {
  const [folder, setFolder] = useState(null)
  const [access, setAccess] = useState(null)
  const [selected, setSelected] = useState(null)
  const [url, setUrl] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef(null)
  const videos = pages.flatMap(({ page }) => (page.localVideos || []).map((video) => ({ ...video, pageId: page.id })))
  const current = videos.find((video) => video.id === selected) || videos[0]

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const handle = await getMeta(FOLDER_KEY)
        const state = handle ? await permission(handle) : null
        if (active) {
          setFolder(handle)
          setAccess(state)
        }
      } catch (err) {
        if (active) setError(`Не удалось проверить доступ к папке видео: ${err.message}`)
      }
    })()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, busy, onClose])

  useEffect(() => {
    setUrl(null)
    if (!open || !current || !folder || access !== 'granted' || !book.slug) return
    let alive = true
    let objectUrl
    ;(async () => {
      try {
        const file = await readLocalVideo(folder, book.slug, current.file)
        objectUrl = URL.createObjectURL(file)
        if (alive) setUrl(objectUrl)
        else URL.revokeObjectURL(objectUrl)
      } catch (err) {
        if (alive) setError(`Не удалось открыть видео «${current.name}»: ${err.message}`)
      }
    })()
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [open, current?.id, current?.file, folder, access, book.slug])

  const chooseFolder = async () => {
    setError('')
    try {
      if (!window.showDirectoryPicker) throw new Error('Для работы с папкой нужен Chrome или Edge.')
      const project = await window.showDirectoryPicker({ mode: 'readwrite', id: 'sketchbooks-project' })
      const manifest = JSON.parse(await (await (await project.getFileHandle('package.json')).getFile()).text())
      if (manifest.name !== 'sketchbooks') throw new Error('Выберите корневую папку проекта sketchbooks.')
      await project.getDirectoryHandle('public')
      const handle = await project.getDirectoryHandle('local-videos', { create: true })
      const state = await permission(handle)
      await setMeta(FOLDER_KEY, handle)
      setFolder(handle)
      setAccess(state)
    } catch (err) {
      if (err.name !== 'AbortError') setError(`Не удалось подключить папку видео: ${err.message}`)
    }
  }

  const allowFolder = async () => {
    setError('')
    try {
      const state = await folder.requestPermission({ mode: 'readwrite' })
      setAccess(state)
      if (state !== 'granted') setError('Доступ к папке видео не предоставлен.')
    } catch (err) {
      setError(`Не удалось получить доступ к папке видео: ${err.message}`)
    }
  }

  const savePage = async (page, localVideos) => {
    const saved = await updatePage(page.id, { localVideos })
    if (!saved) throw new Error('Страница больше не найдена.')
    await onChange()
    try {
      const result = await syncBook(book.id)
      if (!result || result.pending) throw new Error('папка скетчбуков не подключена или нет разрешения на запись')
    } catch (err) {
      throw new Error(`Привязка сохранена в браузере, но не записана в book.json: ${err.message}`)
    }
  }

  const addVideo = async (file) => {
    if (!file) return
    setError('')
    setBusy(true)
    try {
      if (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm|ogv)$/i.test(file.name)) {
        throw new Error('Выберите видеофайл.')
      }
      const page = pages[0]?.page
      if (!page) throw new Error('На развороте нет страницы.')
      const slug = book.slug || `${slugify(book.title)}-${book.id.slice(0, 4)}`
      if (!book.slug) {
        const updated = await updateBook(book.id, { slug })
        if (!updated) throw new Error('Скетчбук больше не найден.')
        onBookChange(updated)
      }
      const id = uid()
      const video = await storeLocalVideo(folder, slug, file, id)
      await savePage(page, [...(page.localVideos || []), video])
      setSelected(id)
    } catch (err) {
      setError(`Не удалось добавить видео: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  const removeVideo = async () => {
    if (!current) return
    setError('')
    setBusy(true)
    try {
      const page = pages.find((entry) => entry.id === current.pageId)?.page
      if (!page) throw new Error('Страница больше не найдена.')
      await savePage(page, (page.localVideos || []).filter((video) => video.id !== current.id))
      setSelected(null)
    } catch (err) {
      setError(`Не удалось убрать привязку: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {videos.length > 0 && (
        <div className="local-video-layer" style={{ width, height }} data-no-drag>
          <button type="button" className="local-video-trigger" onClick={(event) => { event.stopPropagation(); onOpen() }}
            title="Видео разворота" aria-label="Видео разворота">
            ▶
          </button>
        </div>
      )}
      {open && createPortal(
        <div className="scrim" data-no-drag onClick={(event) => event.stopPropagation()} onPointerDown={(event) => {
          if (event.target === event.currentTarget && !busy) onClose()
        }}>
          <div className="dialog local-video-dialog" role="dialog" aria-modal="true" aria-label="Видео разворота">
            <h2>Видео разворота</h2>
            <p className="muted small">Видео доступно только в мастерской. Файлы хранятся в папке local-videos, отдельно от сайта.</p>
            {videos.length > 1 && (
              <label className="field">
                <span>Видео</span>
                <select value={current?.id || ''} onChange={(event) => { setSelected(event.target.value); setError('') }}>
                  {videos.map((video) => <option key={video.id} value={video.id}>{video.name}</option>)}
                </select>
              </label>
            )}
            {current && <strong className="local-video-name">{current.name}</strong>}
            {url && <video className="local-video-player" src={url} controls playsInline
              onError={() => setError('Не удалось воспроизвести видео. Проверьте формат и поддержку браузера.')} />}
            {!folder && <p className="muted small">Выберите корневую папку проекта sketchbooks. В ней будет создана папка local-videos.</p>}
            {folder && access !== 'granted' && <p className="muted small">Для просмотра и добавления нужен доступ к папке видео.</p>}
            {error && <p className="local-video-error" role="alert">{error}</p>}
            <div className="dialog-actions local-video-actions">
              <button type="button" className="btn" onClick={chooseFolder} disabled={busy}
                title="Выберите корневую папку проекта sketchbooks">
                {folder ? 'Выбрать папку видео' : 'Выбрать проект'}
              </button>
              {folder && access !== 'granted' && <button type="button" className="btn" onClick={allowFolder} disabled={busy}>Разрешить доступ</button>}
              {folder && access === 'granted' && <button type="button" className="btn btn-primary" onClick={() => inputRef.current?.click()} disabled={busy}>Добавить видео</button>}
              {current && <button type="button" className="btn" onClick={removeVideo} disabled={busy}>Убрать привязку</button>}
              <button type="button" className="btn" onClick={onClose} disabled={busy}>Закрыть</button>
            </div>
            <input ref={inputRef} type="file" accept="video/*,.mov,.m4v" hidden onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              addVideo(file)
            }} />
            {busy && <p className="muted small">Сохраняем видео и привязку…</p>}
            {current && <p className="muted small">Удаление привязки не удаляет сам видеофайл.</p>}
          </div>
        </div>, document.body,
      )}
    </>
  )
}
