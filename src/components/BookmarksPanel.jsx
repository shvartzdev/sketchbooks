import { useEffect, useRef, useState } from 'react'
import { uid } from '../lib/db.js'
import { sectionsFor } from '../lib/sections.js'

// Цвета стикеров: приглушённые, как у бумажных закладок, и различимые рядом.
export const BOOKMARK_COLORS = ['#e8b84a', '#e07a5f', '#86b59c', '#6f9ec8', '#b99ad6']

function BookmarkRange({ bookmark, pages, minStart, maxEnd, onChange }) {
  const [start, setStart] = useState(String(bookmark.start + 1))
  const [end, setEnd] = useState(String(bookmark.end + 1))
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setStart(String(bookmark.start + 1))
    setEnd(String(bookmark.end + 1))
  }, [bookmark.start, bookmark.end])

  const submit = async (e) => {
    e.preventDefault()
    const startPage = pages[Number(start) - 1]
    const endPage = pages[Number(end) - 1]
    if (!startPage || !endPage) {
      e.currentTarget.reportValidity()
      return
    }
    setSaving(true)
    try {
      await onChange({ pageId: startPage.id, endPageId: endPage.id })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="bookmark-range-form" onSubmit={submit}>
      <label>
        Начало:
        <input
          type="number"
          min={minStart}
          max={Number(end) || bookmark.end + 1}
          step="1"
          required
          disabled={saving}
          value={start}
          aria-label={`Начальная страница раздела ${bookmark.title}`}
          onChange={(e) => setStart(e.target.value)}
        />
      </label>
      <label>
        Конец:
        <input
          type="number"
          min={Number(start) || bookmark.start + 1}
          max={maxEnd}
          step="1"
          required
          disabled={saving}
          value={end}
          aria-label={`Последняя страница раздела ${bookmark.title}`}
          onChange={(e) => setEnd(e.target.value)}
        />
      </label>
      <button
        type="submit"
        className="link-btn small"
        aria-label={`Сохранить границы раздела ${bookmark.title}`}
        disabled={saving}
      >
        {saving ? 'Сохраняем…' : 'ОК'}
      </button>
    </form>
  )
}

function persistRanges(sections, pages) {
  return sections.map(({ start, end, ...bookmark }) => ({
    ...bookmark,
    ...(pages[end] ? { endPageId: pages[end].id } : {}),
  }))
}

/* Закладки книжки — список разделов с диапазонами и настройками стикеров. */
export default function BookmarksPanel({ bookmarks, pages, current, onChange, onGo, onShowMap, onClose }) {
  const ref = useRef(null)
  const fresh = useRef(null) // только что заведённая: сразу даём её назвать

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target) && !e.target.closest('[data-bookmarks-toggle]')) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [onClose])

  useEffect(() => {
    if (!fresh.current) return
    ref.current?.querySelector(`[data-id="${fresh.current}"] input`)?.select()
    fresh.current = null
  })

  const sorted = sectionsFor(bookmarks, pages)
  const startsAtCurrent = sorted.some((section) => section.start === current)

  const add = () => {
    const page = pages[current]
    if (!page) return
    if (startsAtCurrent) return

    const id = uid()
    const containing = sorted.find((section) => current >= section.start && current <= section.end)
    const next = sorted.find((section) => section.start > current)
    const end = containing ? containing.end : (next?.start ?? pages.length) - 1
    const nextBookmarks = persistRanges(sorted, pages).map((bookmark) =>
      containing?.id === bookmark.id
        ? { ...bookmark, endPageId: pages[current - 1].id }
        : bookmark,
    )
    fresh.current = id
    onChange([
      ...nextBookmarks,
      {
        id,
        pageId: page.id,
        endPageId: pages[end].id,
        title: 'Раздел',
        color: BOOKMARK_COLORS[bookmarks.length % BOOKMARK_COLORS.length],
      },
    ])
  }

  const update = (id, patch) =>
    onChange(persistRanges(sorted, pages).map((b) => (b.id === id ? { ...b, ...patch } : b)))

  return (
    <div className="bookmarks-panel" ref={ref}>
      <div className="bookmarks-head">
        <span>Закладки</span>
        <button
          className="btn btn-primary small-btn"
          onClick={add}
          disabled={!pages[current] || startsAtCurrent}
          title={startsAtCurrent ? 'На этой странице уже начинается раздел' : undefined}
        >
          + на стр. {current + 1}
        </button>
      </div>

      {sorted.length === 0 ? (
        <p className="muted small bookmarks-empty">
          Закладка отмечает диапазон страниц и торчит из обреза, как стикер. Откройте нужную
          страницу и нажмите «+».
        </p>
      ) : (
        <ul className="bookmarks-list">
          {sorted.map((b, index) => (
            <li key={b.id} data-id={b.id}>
              <div className="bookmark-row">
                <span className="bookmark-dot" style={{ background: b.color }} />
                <input
                  value={b.title}
                  maxLength={40}
                  onChange={(e) => update(b.id, { title: e.target.value })}
                  onBlur={(e) => !e.target.value.trim() && update(b.id, { title: 'Раздел' })}
                  onKeyDown={(e) => e.key === 'Enter' && e.target.blur()}
                />
                <button
                  className="link-btn small bookmark-range"
                  onClick={() => onGo(b.pageId)}
                  disabled={b.hidden || b.end < b.start}
                  title={b.hidden ? 'Раздел скрыт' : 'Открыть страницу'}
                >
                  {b.end < b.start ? 'нет страниц' : `стр. ${b.start + 1}–${b.end + 1}`}
                </button>
                <button
                  type="button"
                  className="bookmark-visibility"
                  aria-label={b.hidden ? `Показать раздел ${b.title}` : `Скрыть раздел ${b.title}`}
                  aria-pressed={!!b.hidden}
                  title={b.hidden ? 'Показать раздел' : 'Скрыть раздел'}
                  onClick={() => update(b.id, { hidden: !b.hidden })}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                    <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
                    <circle cx="12" cy="12" r="3" />
                    {b.hidden && <path d="M4 4 20 20" />}
                  </svg>
                </button>
                <button
                  className="link-btn small danger"
                  title="Удалить закладку"
                  onClick={() => onChange(persistRanges(sorted, pages).filter((x) => x.id !== b.id))}
                >
                  ×
                </button>
              </div>
              <div className="bookmark-tools">
                {BOOKMARK_COLORS.map((c) => (
                  <button
                    key={c}
                    className={'bookmark-swatch' + (b.color === c ? ' bookmark-swatch-on' : '')}
                    style={{ background: c }}
                    aria-label="Цвет закладки"
                    onClick={() => update(b.id, { color: c })}
                  />
                ))}
                {b.end >= b.start && (
                  <BookmarkRange
                    bookmark={b}
                    pages={pages}
                    minStart={sorted[index - 1] ? sorted[index - 1].end + 2 : 1}
                    maxEnd={sorted[index + 1]?.start ?? pages.length}
                    onChange={(range) => update(b.id, range)}
                  />
                )}
                <div className="bookmark-location">
                  <span>{b.locationName || 'Локация не выбрана'}</span>
                  <button
                    type="button"
                    className="link-btn small"
                    disabled={b.hidden || b.end < b.start}
                    onClick={() => onShowMap?.(b.pageId, b.id)}
                  >
                    Выбрать на карте
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
