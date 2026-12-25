import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { addPages, addPageText, deletePages, getBook, insertPages, listPages, saveMapGroup, saveSpreadImage, saveSpreadText, updateBook, updatePage, updatePagesLocation, uid } from '../lib/db.js'
import { prepareScans } from '../lib/images.js'
import { deriveCropH } from '../lib/crop.js'
import { askPermission, folderState, getFolder, syncBook } from '../lib/folder.js'
import { bookToPdf } from '../lib/pdf.js'
import { MAX_GESTURE_TURNS, useFlipper } from '../lib/flip.js'
import { loadBook } from '../lib/library.js'
import { prefetch, stopPrefetch } from '../lib/prefetch.js'
import { hiddenPageIndexes, sectionsFor, visibleSlots } from '../lib/sections.js'
import { EDITOR } from '../lib/mode.js'
import PageRail from './PageRail.jsx'
import PageContent, { isPageBackgroundImage } from './PageContent.jsx'
import BookCover from './BookCover.jsx'
import PageEditor from './PageEditor.jsx'
import PageZoom from './PageZoom.jsx'
import PhotoZoom from './PhotoZoom.jsx'
import BookmarksPanel from './BookmarksPanel.jsx'
import MapLens from './MapLens.jsx'
import MapPlacementEditor from './MapPlacementEditor.jsx'
import SpreadImages from './SpreadImages.jsx'
import SpreadText from './SpreadText.jsx'
import { mapItemFrame, newMapPage } from '../lib/mapPages.js'
import { pageDeletionImpact } from '../lib/pageActions.js'
import { Confirm, NumberAsk } from './Dialog.jsx'

/*
 * Книжка собрана из листов. Лист i — одна физическая бумажка:
 * лицо = слот 2i, оборот = слот 2i+1. Слоты идут так:
 *   0 — обложка, 1 — форзац, дальше страницы.
 * Поэтому книжка открывается на обложке, а первая страница ложится справа,
 * как в настоящей книге. Позиция t — сколько листов перевёрнуто.
 */

const WINDOW = 6 // сколько листов держим смонтированными по каждую сторону

/*
 * Стопка под разворотом. Каждый следующий лист выступает чуть меньше
 * предыдущего — так лежит настоящая пачка бумаги, у которой края к низу
 * сходятся. Уменьшение скромное: оно съедает вылет с обеих сторон.
 */
const PEEK_STEPS = [11, 9, 7.5, 6, 5]
const PEEK_OFFSET = PEEK_STEPS.reduce(
  (acc, step) => [...acc, acc[acc.length - 1] + step],
  [0],
)
const PEEK_MAX = PEEK_STEPS.length
const peekShift = (n) => PEEK_OFFSET[Math.min(PEEK_MAX, Math.round(n))]
const peekScale = (n) => 1 - Math.min(PEEK_MAX, n) * 0.006

// Насколько лист выступает из-под разворота: справа считаем от первого
// нераскрытого, слева — от того, что лежит под левой страницей.
const peekOf = (d) => (d > 0 ? Math.min(PEEK_MAX, d) : Math.max(0, Math.min(PEEK_MAX, -d - 1)))
export default function BookView({ bookId, onBack, entrance = null, onEntered }) {
  const [book, setBook] = useState(null)
  const [pages, setPages] = useState([])
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(null)
  const [dropping, setDropping] = useState(false)
  const [selected, setSelected] = useState(0)
  const [editing, setEditing] = useState(null) // индекс страницы, открытой крупно
  const [editingSpreadImage, setEditingSpreadImage] = useState(null)
  const [editingSpreadText, setEditingSpreadText] = useState(null)
  const [ask, setAsk] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [zoom, setZoom] = useState(null) // страница, открытая крупно (витрина)
  const [photoZoom, setPhotoZoom] = useState(null)
  const [marksOpen, setMarksOpen] = useState(false) // панель закладок
  const [mapOpen, setMapOpen] = useState(false)
  const [mapPickRequest, setMapPickRequest] = useState(0)
  const [mapSectionId, setMapSectionId] = useState(null)
  const [mapPlacement, setMapPlacement] = useState(null)
  const [addMenuOpen, setAddMenuOpen] = useState(false)
  const [preload, setPreload] = useState(null) // { done, total } — довозим книжку
  const [renaming, setRenaming] = useState(false)
  const [notice, setNotice] = useState(null) // что не удалось прочитать
  const [sync, setSync] = useState({ state: 'none' }) // как дела с папкой на диске

  const stageRef = useRef(null)
  const addMenuRef = useRef(null)
  const pageFileRef = useRef(null)
  const spreadFileRef = useRef(null)
  const spreadRef = useRef(null)
  const leftBlockRef = useRef(null)
  const rightBlockRef = useRef(null)
  const leafEls = useRef(new Map())
  const strideRef = useRef(1)
  const [box, setBox] = useState({ w: 0, h: 0 })

  useEffect(() => {
    if (!addMenuOpen) return
    const closeOnOutside = (event) => {
      if (!addMenuRef.current?.contains(event.target)) setAddMenuOpen(false)
    }
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setAddMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [addMenuOpen])

  // Книжка целиком: обложка и форзац спереди, страницы, форзац и задняя
  // обложка сзади. Если страниц нечётное число, последний лист остаётся
  // с чистым оборотом — как в настоящей книжке.
  const sections = useMemo(() => sectionsFor(book?.bookmarks || [], pages), [book, pages])
  const currentSection = useMemo(
    () => sections.find((section) => section.start <= selected && section.end >= selected) || null,
    [sections, selected],
  )
  const mapSection = sections.find((section) => section.id === mapSectionId) || currentSection
  const mapTarget = mapSection || (pages[selected] ? {
    id: `page-${pages[selected].id}`,
    title: `Разворот · стр. ${selected + 1}`,
    pageId: pages[selected].id,
    locationName: pages[selected].locationName,
    lat: pages[selected].lat,
    lon: pages[selected].lon,
  } : null)
  const hidden = useMemo(() => hiddenPageIndexes(sections), [sections])
  const mapLocations = useMemo(() => {
    const pageLocations = pages.flatMap((page, index) => page.locationName && Number.isFinite(page.lat) && Number.isFinite(page.lon)
      && !hidden.has(index)
      ? [{
          id: `page-${page.id}`,
          title: `Страница ${index + 1}`,
          pageId: page.id,
          locationName: page.locationName,
          lat: page.lat,
          lon: page.lon,
        }]
      : [])
    return [...sections.filter((section) => !section.hidden), ...pageLocations]
  }, [sections, pages, hidden])
  const hiddenKey = [...hidden].join(',')
  const slots = useMemo(() => visibleSlots(pages, hidden), [pages, hidden])
  const visiblePages = useMemo(() => pages.map((_, i) => i).filter((i) => !hidden.has(i)), [pages, hidden])
  const slotForPage = useMemo(() => new Map(
    slots.map((slot, i) => [slot.index, i]).filter(([page]) => page !== undefined),
  ), [slots])
  const leaves = slots.length / 2

  /*
   * Закладки держатся за страницу по её id: вставят страницы раньше — закладка
   * уедет вместе со своей страницей. Здесь же решаем, на каком она листе и
   * какая по счёту вдоль обреза, чтобы стикеры не налезали друг на друга.
   */
  const marks = useMemo(() => {
    if (!book) return []
    return sections
      .filter((b) => !b.hidden && b.end >= b.start && slotForPage.has(b.start))
      .map((b, k) => ({ ...b, page: b.start, k, leaf: Math.floor(slotForPage.get(b.start) / 2) }))
  }, [book, sections, slotForPage])
  const maxTurn = pages.length === 0 ? 0 : leaves
  const leavesRef = useRef(leaves)
  leavesRef.current = leaves

  // Положение листа по позиции t. Той же формулой ставим лист при первой
  // отрисовке: иначе кадр до layout() все листы лежат стопкой без поворота,
  // и вместо обложки успевает мелькнуть страница из середины.
  const leafTransform = (i, t) => {
    const d = i - t
    const turn = Math.max(0, Math.min(1, t - i))
    // Выглядывают только листы ЗА разворотом. Сам разворот — это лист t
    // (правая страница) и лист t-1 (левая), они стоят ровно, без смещения:
    // иначе левая страница выглядит утопленной.
    const peek = peekOf(d)
    const shift = peekShift(peek).toFixed(1)
    const scale = peekScale(peek).toFixed(4)
    return {
      transform:
        `rotateY(${(-turn * 180).toFixed(2)}deg)` +
        ` translateZ(${(-d * 0.6).toFixed(2)}px)` +
        ` translateX(${shift}px) scale(${scale})`,
      zIndex: turn > 0.001 && turn < 0.999 ? 900 : 10,
      '--turn': Math.sin(turn * Math.PI).toFixed(3),
    }
  }

  const layout = useCallback((t) => {
    leafEls.current.forEach((el) => {
      if (!el) return
      const i = Number(el.dataset.i)
      const d = i - t
      const turn = Math.max(0, Math.min(1, t - i))
      const peek = peekOf(d)
      el.style.transform =
        `rotateY(${(-turn * 180).toFixed(2)}deg)` +
        ` translateZ(${(-d * 0.6).toFixed(2)}px)` +
        ` translateX(${peekShift(peek).toFixed(1)}px) scale(${peekScale(peek).toFixed(4)})`
      el.style.zIndex = turn > 0.001 && turn < 0.999 ? '900' : '10'
      el.style.setProperty('--turn', Math.sin(turn * Math.PI).toFixed(3))
    })
    // Половинки бумажного блока — это подложка под стопку листов, и нужны они
    // только там, где стопка есть. Слева она появляется, когда первый лист уже
    // лёг (и сам её закрывает, так что включение не видно), справа исчезает,
    // когда перевёрнут последний. Иначе у краёв книжки висит лишняя страница.
    if (leftBlockRef.current) leftBlockRef.current.style.opacity = t >= 0.98 ? '1' : '0'
    if (rightBlockRef.current) {
      rightBlockRef.current.style.opacity = t <= leavesRef.current - 0.98 ? '1' : '0'
    }
  }, [])

  const { index, posRef, goTo, step, handlers, onWheel, wasDragged } = useFlipper({
    count: maxTurn + 1,
    strideRef,
    onFrame: layout,
  })

  const goToPage = useCallback(
    (p, opts) => {
      const slot = slotForPage.get(p)
      if (slot !== undefined) goTo(Math.min(maxTurn, Math.floor((slot + 1) / 2)), opts)
    },
    [goTo, maxTurn, slotForPage],
  )

  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const previousHiddenKey = useRef(hiddenKey)
  useLayoutEffect(() => {
    if (previousHiddenKey.current === hiddenKey) return
    previousHiddenKey.current = hiddenKey
    const current = selectedRef.current
    const target = visiblePages.find((p) => p >= current) ?? visiblePages[visiblePages.length - 1]
    if (target === undefined) goTo(0, { instant: true })
    else {
      setSelected(target)
      goToPage(target, { instant: true })
    }
  }, [hiddenKey, visiblePages, goTo, goToPage])

  const adjacentPage = (page, direction) =>
    direction > 0
      ? visiblePages.find((p) => p > page)
      : [...visiblePages].reverse().find((p) => p < page)

  // Переход к только что добавленной странице нельзя делать сразу: предел
  // листания считается по текущему списку страниц, и цель обрезалась бы
  // старым концом книжки. Поэтому запоминаем цель и прыгаем следующим кадром.
  const [pendingPage, setPendingPage] = useState(null)

  /*
   * Полные снимки берём сначала только для двух страниц, которые сейчас видно,
   * а соседние листы догружаем, когда листание остановилось. На узком канале
   * это разница между «разворот стал резким за секунду» и «шесть страниц
   * качаются разом, и первой доезжает случайная».
   */
  const [wide, setWide] = useState(false)
  useEffect(() => {
    setWide(false)
    const t = setTimeout(() => setWide(true), 900)
    return () => clearTimeout(t)
  }, [index])

  const pickPage = useCallback(
    (p) => {
      setSelected(p)
      goToPage(p)
    },
    [goToPage],
  )
  // что сейчас на развороте
  const leftSlot = slots[index * 2 - 1]
  const rightSlot = slots[index * 2]
  const activePages = useMemo(
    () => [leftSlot, rightSlot].filter((s) => s?.kind === 'page').map((s) => s.index),
    [leftSlot, rightSlot],
  )

  useEffect(() => {
    if (activePages.length && !activePages.includes(selected)) {
      setSelected(activePages[activePages.length - 1])
    }
  }, [activePages, selected])

  /*
   * Раскрытие. Книжка возникает на месте корешка на полке, вырастает к зрителю
   * и по дороге распахивается на первый разворот: обложка уезжает влево той же
   * пружиной, что и обычное листание. Полка под ней в это время гаснет.
   */
  const opened = useRef(false)
  const enter = useRef({})
  enter.current = { entrance, goTo, onEntered }
  const timers = useRef([])

  useEffect(() => {
    if (loading || opened.current || !pages.length) return
    const { entrance: from } = enter.current
    const el = spreadRef.current
    // Полёт возможен только когда сцена измерена: до этого разворот нулевой
    // и лететь неоткуда. Ждём — эффект вернётся, когда размер появится.
    if (from && (!el || !box.w)) return
    opened.current = true

    if (el && from) {
      const to = el.getBoundingClientRect()
      const scale = from.height / to.height
      const dx = from.left + from.width / 2 - (to.left + to.width / 2)
      const dy = from.top + from.height / 2 - (to.top + to.height / 2)
      el.animate(
        [
          { transform: `translate(-50%, -50%) translate(${dx}px, ${dy}px) scale(${scale})` },
          { transform: 'translate(-50%, -50%) scale(1)' },
        ],
        { duration: 480, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
      )
    }
    // Таймеры одноразовые и живут вне уборки эффекта: иначе повторный запуск
    // эффекта (функции приходят новыми на каждый рендер) гасил бы их, и книжка
    // не раскрывалась бы и не «приземлялась».
    timers.current = [
      setTimeout(() => enter.current.goTo(1), from ? 150 : 120),
      setTimeout(() => enter.current.onEntered?.(), from ? 470 : 0),
    ]
  }, [loading, pages.length, box.w])

  // Страховка: если сцена так и не измерилась, книжка всё равно открывается —
  // просто без полёта, а не остаётся висеть на полке.
  useEffect(() => {
    if (loading || !pages.length) return
    const t = setTimeout(() => {
      if (opened.current) return
      opened.current = true
      enter.current.goTo(1)
      enter.current.onEntered?.()
    }, 600)
    return () => clearTimeout(t)
  }, [loading, pages.length])

  useEffect(() => () => timers.current.forEach(clearTimeout), [])

  useEffect(() => {
    if (pendingPage == null) return
    // без анимации: пролистывать полкниги пружиной после каждого добавления незачем
    if (slotForPage.has(pendingPage)) goToPage(pendingPage, { instant: true })
    else setNotice('Новые страницы находятся в скрытом разделе. Покажите его в закладках.')
    setPendingPage(null)
  }, [pendingPage, goToPage, slotForPage])

  /* ---------- данные ---------- */

  const reload = useCallback(async () => {
    const fresh = await listPages(bookId)
    setPages(fresh)
    return fresh
  }, [bookId])

  useEffect(() => {
    let alive = true
    ;(async () => {
      try {
        const { book: b, pages: p } = await loadBook(bookId)
        if (!alive) return
        setBook(b)
        setPages(p)
      } catch {
        if (alive) setBook(null)
      }
      if (alive) setLoading(false)
    })()
    return () => {
      alive = false
    }
  }, [bookId])

  /*
   * Книжка целиком — превьюшками, по порядку, в один поток. Пока она едет,
   * внизу видно, сколько осталось: ожидание должно быть понятным, а не
   * «почему-то пусто». Когда довезли, листается всё и мгновенно.
   */
  useEffect(() => {
    if (EDITOR || !pages.length) return
    const urls = pages.flatMap((p, i) => hidden.has(i) ? [] : (p.items || []).map((it) => it.thumb)).filter(Boolean)
    if (!urls.length) return
    prefetch(urls, (done, total) => setPreload(done >= total ? null : { done, total }))
    return stopPrefetch
  }, [pages, hidden])

  /* ---------- размер разворота ---------- */

  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage || !book) return
    const measure = () => {
      const rect = stage.getBoundingClientRect()
      // На телефоне разворот и так еле помещается по ширине, поэтому там книжка
      // занимает экран целиком; на большом экране остаются поля.
      const narrow = rect.width < 700
      const maxW = rect.width * (narrow ? 0.98 : 0.9)
      const maxH = rect.height * (narrow ? 0.94 : 0.88)
      // Разворот занимает сцену целиком, какого бы формата ни была книжка:
      // открытая книжка не должна выглядеть меньше своей обложки на полке.
      const pxPerMm = Math.min(maxW / (book.widthMm * 2), maxH / book.heightMm)
      const w = book.widthMm * 2 * pxPerMm
      const h = book.heightMm * pxPerMm
      // ход листания: столько пикселей ведения — один лист; дальше по сцене
      // включается непрерывная прокрутка
      strideRef.current = Math.max(60, Math.min(140, rect.width * 0.09))
      setBox({ w: Math.round(w / 2), h: Math.round(h), stage: Math.round(rect.width) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(stage)
    return () => ro.disconnect()
  }, [book])

  useLayoutEffect(() => {
    layout(posRef.current)
  }, [layout, posRef, index, pages, box])

  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [onWheel, pages.length])

  /* ---------- клавиатура ---------- */

  const keySteps = useRef(new Map())
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.matches?.('input, textarea')) return
      if (editing !== null || mapPlacement !== null || ask || zoom !== null || photoZoom !== null)
        return // модалки разбираются с клавишами сами
      if (e.key === 'Escape') {
        onBack()
      } else if (['ArrowRight', 'PageDown', 'ArrowLeft', 'PageUp'].includes(e.key)) {
        const count = e.repeat ? keySteps.current.get(e.key) || 0 : 0
        if (count >= MAX_GESTURE_TURNS) return
        keySteps.current.set(e.key, count + 1)
        step(e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : -1)
      } else if (e.key === 'Home') {
        goTo(0)
      } else if (e.key === 'End') {
        goTo(maxTurn)
      }
    }
    const onKeyUp = (e) => keySteps.current.delete(e.key)
    const onBlur = () => keySteps.current.clear()
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [ask, editing, goTo, mapPlacement, maxTurn, onBack, photoZoom, step, zoom])

  // сообщение само уходит: это уведомление, а не диалог
  useEffect(() => {
    if (!notice) return
    const id = setTimeout(() => setNotice(null), 9000)
    return () => clearTimeout(id)
  }, [notice])

  const reportFailed = useCallback((prepared) => {
    const failed = prepared.failed || []
    if (!failed.length) return
    const shown = failed.slice(0, 3).join(', ')
    const rest = failed.length > 3 ? ` и ещё ${failed.length - 3}` : ''
    setNotice(`Не удалось прочитать: ${shown}${rest}`)
  }, [])

  /* ---------- страницы ---------- */

  const addBlanks = useCallback(
    async (count) => {
      const n = Math.max(1, Math.min(500, Math.round(count) || 0))
      await addPages(
        bookId,
        Array.from({ length: n }, () => ({ items: [] })),
      )
      const fresh = await reload()
      setPendingPage(fresh.length - n)
    },
    [bookId, reload],
  )

  const addMapPage = useCallback(async () => {
    try {
      let targets = [leftSlot, rightSlot].flatMap((slot, side) =>
        slot?.kind === 'page' ? [{ id: slot.page.id, side }] : [],
      )
      if (targets.length < 2) {
        const lastSection = sections[sections.length - 1]
        if (lastSection?.hidden && !lastSection.endPageId) {
          setNotice('Покажите последний раздел, чтобы добавить новый разворот для карты.')
          return
        }
        const canCompleteSpread = targets.length === 1 && targets[0].side === 0 &&
          targets[0].id === pages[pages.length - 1]?.id
        const filler = !canCompleteSpread && pages.length % 2 === 0 ? 1 : 0
        const count = canCompleteSpread ? 1 : filler + 2
        const created = await addPages(bookId, Array.from({ length: count }, () => ({ items: [] })))
        const fresh = await reload()
        const nextHidden = hiddenPageIndexes(sectionsFor(book?.bookmarks || [], fresh))
        const nextSlots = visibleSlots(fresh, nextHidden)
        const newPages = canCompleteSpread ? [targets[0].id, created[0].id] : created.slice(filler).map((page) => page.id)
        targets = newPages.map((id) => {
          const slot = nextSlots.findIndex((entry) => entry.page?.id === id)
          if (slot < 0) throw new Error('Новый разворот скрыт. Покажите его в закладках.')
          return { id, side: slot % 2 === 0 ? 1 : 0 }
        })
        if (targets[0].side !== 0 || targets[1].side !== 1) {
          throw new Error('Не удалось создать две соседние страницы для карты.')
        }
        clearTimeout(timers.current[0])
        setPendingPage(fresh.findIndex((page) => page.id === newPages[0]))
        setNotice(canCompleteSpread ? 'Добавлена вторая страница разворота.' : 'Для карты добавлен новый разворот.')
      }
      setMapPlacement({
        groupId: uid(),
        pages: targets,
        value: { frame: { x: 0, y: 0, w: 1, h: 1 }, map: newMapPage(), locked: false },
      })
    } catch (error) {
      setNotice(`Не удалось добавить карту: ${error.message}`)
    }
  }, [book, bookId, leftSlot, pages, reload, rightSlot, sections])

  const insertBlanksAfterSpread = useCallback(
    async (count) => {
      const n = Math.max(1, Math.min(500, Math.round(count) || 0))
      const lastPage = activePages.length
        ? Math.max(...activePages)
        : index === 0
          ? -1
          : pages.length - 1
      const at = activePages.length
        ? Math.min(pages.length, lastPage + (lastPage % 2 === 1 ? 2 : 1))
        : lastPage + 1
      await insertPages(
        bookId,
        at,
        Array.from({ length: n }, () => ({ items: [] })),
      )
      await reload()
      setPendingPage(at)
    },
    [activePages, bookId, index, pages.length, reload],
  )

  // доли страницы под картинку: вписываем целиком, пропорции сохраняем
  const fitItem = useCallback(
    (prepared, fill = 0.72, nudge = 0) => {
      const pageAspect = book.widthMm / book.heightMm
      const imgAspect = prepared.w / prepared.h
      let w = fill
      let h = (w * pageAspect) / imgAspect
      if (h > fill) {
        const k = fill / h
        w *= k
        h *= k
      }
      return {
        id: uid(),
        blob: prepared.blob,
        thumb: prepared.thumb,
        iw: prepared.w, // размеры исходника — по ним считается кадрирование
        ih: prepared.h,
        crop: { x: 0, y: 0, w: 1, h: 1 },
        w,
        h,
        x: Math.min(1 - w, Math.max(0, (1 - w) / 2 + nudge)),
        y: Math.min(1 - h, Math.max(0, (1 - h) / 2 + nudge)),
      }
    },
    [book],
  )

  // «Добавить изображение» — кладём картинки на выбранную страницу
  const addImagesToPage = useCallback(
    async (files, pageIndex) => {
      if (pageIndex != null && pages[pageIndex]?.map) {
        setNotice('На страницу карты нельзя добавить изображения.')
        return
      }
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
      if (!list.length) return
      setImporting({ done: 0, total: list.length })
      const prepared = await prepareScans(list, (done, total) => setImporting({ done, total }))
      setImporting(null)
      reportFailed(prepared)
      if (!prepared.length) return

      let target = pageIndex
      let current = pages
      if (target == null || !current[target]) {
        await addPages(bookId, [{ items: [] }])
        current = await reload()
        target = current.length - 1
      }
      const page = current[target]
      const base = page.items?.length || 0
      const items = [
        ...(page.items || []),
        ...prepared.map((p, i) => fitItem(p, 0.72, (base + i) * 0.03)),
      ]
      await updatePage(page.id, { items })
      await reload()
      setSelected(target)
      setPendingPage(target)
      setEditing(target)
    },
    [bookId, fitItem, goToPage, pages, reload, reportFailed],
  )

  const addImagesToSpread = useCallback(async (files) => {
    const list = Array.from(files).filter((file) => file.type.startsWith('image/') || /\.hei[cf]$/i.test(file.name || ''))
    if (!list.length) return
    try {
      setImporting({ done: 0, total: list.length })
      const prepared = await prepareScans(list, (done, total) => setImporting({ done, total }))
      reportFailed(prepared)
      if (!prepared.length) return
      let targets = [leftSlot, rightSlot].flatMap((slot, side) =>
        slot?.kind === 'page' ? [{ id: slot.page.id, side }] : [])
      if (!targets.length && visiblePages.length) {
        const first = visiblePages[0]
        const turn = Math.floor((slotForPage.get(first) + 1) / 2)
        targets = [slots[turn * 2 - 1], slots[turn * 2]].flatMap((slot, side) =>
          slot?.kind === 'page' ? [{ id: slot.page.id, side }] : [])
        setPendingPage(first)
      } else if (!targets.length) {
        const [created] = await addPages(bookId, [{ items: [] }])
        const fresh = await reload()
        targets = [{ id: created.id, side: 1 }]
        setPendingPage(fresh.findIndex((page) => page.id === created.id))
      }
      if (targets.some(({ id }) => pages.find((page) => page.id === id)?.map)) {
        setNotice('Сначала преобразуйте старую страницу карты в объект карты.')
        return
      }
      for (const [index, preparedImage] of prepared.entries()) {
        const item = fitItem(preparedImage)
        const offset = Math.min(index * 0.025, 0.15)
        await saveSpreadImage(targets, { ...item, x: 1 - item.w / 2 + offset, y: item.y + offset, rot: 0 })
      }
      await reload()
    } catch (error) {
      await reload()
      setNotice(`Не удалось добавить изображение: ${error.message}`)
    } finally {
      setImporting(null)
    }
  }, [bookId, fitItem, leftSlot, pages, reload, reportFailed, rightSlot, slotForPage, slots, visiblePages])

  const addTextToSpread = useCallback(async () => {
    try {
      let index = activePages.includes(selected) ? selected : activePages.at(-1) ?? visiblePages[0]
      let page = pages[index]
      if (!page) {
        const [created] = await addPages(bookId, [{ items: [] }])
        const fresh = await reload()
        index = fresh.findIndex((entry) => entry.id === created.id)
        page = created
      }
      if (page.map) {
        setNotice('Сначала преобразуйте старую страницу карты в объект карты.')
        return
      }
      const item = { id: uid(), kind: 'text', text: 'Текст', x: 0.12, y: 0.44, w: 0.76, h: 0.12,
        rot: 0, size: 0.05, align: 'center', color: '#2a241c', font: 'serif', weight: 400 }
      await addPageText(page.id, item)
      await reload()
      setSelected(index)
      setPendingPage(index)
      setEditingSpreadImage(null)
      setEditingSpreadText({ pageId: page.id, id: item.id, initiallyEditing: true })
    } catch (error) {
      setNotice(`Не удалось добавить текст: ${error.message}`)
    }
  }, [activePages, bookId, pages, reload, selected, visiblePages])

  // Половина снимка разворота: рамка во всю страницу, а кадр показывает
  // левую или правую часть фотографии. Две такие страницы, оказавшись рядом,
  // складываются обратно в целый снимок.
  const halfItem = useCallback(
    (prepared, side) => {
      const pageAspect = book.widthMm / book.heightMm
      const imgAspect = prepared.w / prepared.h
      const frame = { x: 0, y: 0, w: 1, h: 1 }
      let w = 0.5
      let h = deriveCropH(w, frame, pageAspect, imgAspect)
      if (h > 1) {
        w /= h
        h = 1
      }
      // Половинки идут встык по середине снимка: левая заканчивается ровно там,
      // где начинается правая. Если снимок шире разворота, лишнее срезается
      // по внешним краям — а не выпадает полоской из середины картинки.
      return {
        ...frame,
        id: uid(),
        blob: prepared.blob,
        thumb: prepared.thumb,
        iw: prepared.w,
        ih: prepared.h,
        rot: 0,
        crop: {
          w,
          h,
          x: side === 'left' ? Math.max(0, 0.5 - w) : Math.min(1 - w, 0.5),
          y: (1 - h) / 2,
        },
      }
    },
    [book],
  )

  // Снимок раскрытого скетчбука: режем пополам и кладём на тот разворот,
  // который сейчас открыт — на левую страницу левую половину, на правую правую.
  // Если разворот неполный (стоим на обложке) или снимков несколько, лишнее
  // уходит новыми разворотами в конец.
  const addSpreadImages = useCallback(
    async (files) => {
      if (activePages.length === 2 && activePages.some((index) => pages[index]?.map)) {
        setNotice('На разворот с картой нельзя добавить изображение.')
        return
      }
      const list = Array.from(files).filter(
        (f) => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name || ''),
      )
      if (!list.length) return
      setImporting({ done: 0, total: list.length })
      const prepared = await prepareScans(list, (done, total) => setImporting({ done, total }))
      setImporting(null)
      reportFailed(prepared)
      if (!prepared.length) return

      const left = leftSlot?.kind === 'page' ? leftSlot.index : null
      const right = rightSlot?.kind === 'page' ? rightSlot.index : null
      let rest = prepared

      if (left != null && right != null) {
        const shot = prepared[0]
        rest = prepared.slice(1)
        const leftPage = pages[left]
        const rightPage = pages[right]
        await updatePage(leftPage.id, {
          items: [...(leftPage.items || []), halfItem(shot, 'left')],
        })
        await updatePage(rightPage.id, {
          items: [...(rightPage.items || []), halfItem(shot, 'right')],
        })
      }

      if (rest.length) {
        // соседние страницы — это пара «нечётная, чётная» в счёте с нуля,
        // поэтому иногда нужен один добор, чтобы разворот не разъехался
        const filler = pages.length % 2 === 0 ? 1 : 0
        const additions = filler ? [{ items: [] }] : []
        rest.forEach((p) => {
          additions.push({ items: [halfItem(p, 'left')] })
          additions.push({ items: [halfItem(p, 'right')] })
        })
        await addPages(bookId, additions)
      }

      await reload()
      if (rest.length) {
        setPendingPage(pages.length + (pages.length % 2 === 0 ? 1 : 0))
        if (rest.length < prepared.length) {
          setNotice('Первый снимок лёг на открытый разворот, остальные — новыми в конец')
        }
      } else {
        setSelected(left)
      }
    },
    [activePages, bookId, halfItem, leftSlot, pages, reload, reportFailed, rightSlot],
  )

  /* ---------- автосохранение в папку ---------- */

  // Любое изменение книжки или её страниц через паузу уезжает в привязанную
  // папку. Пауза нужна, чтобы возня с картинкой не писала на диск по кадру.
  const syncTimer = useRef(0)
  const runSync = useCallback(async () => {
    const handle = await getFolder()
    if (!handle) return setSync({ state: 'none' })
    const name = handle.name
    if ((await folderState(handle)) !== 'granted') return setSync({ state: 'prompt', name })
    setSync({ state: 'saving', name })
    try {
      const res = await syncBook(bookId)
      setSync({ state: 'saved', name, slug: res?.slug })
    } catch (err) {
      setSync({ state: 'error', name, message: err.message })
    }
  }, [bookId])

  useEffect(() => {
    if (loading || !EDITOR) return
    clearTimeout(syncTimer.current)
    syncTimer.current = setTimeout(runSync, 1200)
    return () => clearTimeout(syncTimer.current)
  }, [book, pages, loading, runSync])

  // PDF — это гостинец наружу: показать, распечатать, отправить. В папку
  // репозитория он намеренно не кладётся, иначе каждая пересборка добавляла бы
  // в git многомегабайтный файл целиком.
  const savePdf = async () => {
    try {
      setImporting({ done: 0, total: pages.length, label: 'Собираем PDF' })
      const { blob, name, pages: count } = await bookToPdf(bookId, {
        onProgress: (done, total) => setImporting({ done, total, label: 'Собираем PDF' }),
        source: EDITOR ? undefined : { book, pages },
      })
      setImporting(null)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 20000)
      setNotice(`PDF готов: ${name}, страниц ${count}`)
    } catch (err) {
      setImporting(null)
      setNotice(`Не получилось собрать PDF: ${err.message}`)
    }
  }

  const grantFolder = async () => {
    const handle = await getFolder()
    if (!handle) return
    if ((await askPermission(handle)) === 'granted') runSync()
    else setSync({ state: 'prompt', name: handle.name })
  }

  // перетаскивание файлов — каждая картинка становится отдельной страницей
  const addPagesFromImages = useCallback(
    async (files) => {
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'))
      if (!list.length) return
      setImporting({ done: 0, total: list.length })
      const prepared = await prepareScans(list, (done, total) => setImporting({ done, total }))
      setImporting(null)
      reportFailed(prepared)
      if (!prepared.length) return
      await addPages(
        bookId,
        prepared.map((p) => ({ items: [fitItem(p, 0.88)] })),
      )
      const fresh = await reload()
      setPendingPage(fresh.length - prepared.length)
    },
    [bookId, fitItem, reload, reportFailed],
  )

  // Старые страницы держат скан подложкой во всю страницу. Перед правкой
  // превращаем его в обычную картинку — тогда её можно двигать и кадрировать.
  // Рамку подбираем «по картинке», так что внешне страница не меняется.
  const ensureEditable = useCallback(
    async (i) => {
      const page = pages[i]
      if (!page?.blob) return
      const item = fitItem({ blob: page.blob, thumb: page.thumb, w: page.w, h: page.h }, 1)
      await updatePage(page.id, {
        items: [item, ...(page.items || [])],
        blob: null,
        thumb: null,
      })
      await reload()
    },
    [fitItem, pages, reload],
  )

  const openLegacyMap = useCallback((i) => {
    const page = pages[i]
    const position = slotForPage.get(i)
    const turn = position == null ? null : Math.floor((position + 1) / 2)
    const targets = (turn == null ? [] : [slots[turn * 2 - 1], slots[turn * 2]]).flatMap((slot, side) =>
      slot?.kind === 'page' ? [{ id: slot.page.id, side }] : [],
    )
    const target = targets.find((entry) => entry.id === page?.id)
    if (!target) {
      setNotice('Откройте страницу карты на развороте, чтобы изменить её.')
      return
    }
    setEditing(null)
    setMapPlacement({
      groupId: uid(),
      pages: targets,
      existing: true,
      legacyPageId: page.id,
      value: { frame: { x: target.side / 2, y: 0, w: 0.5, h: 1 }, map: page.map, locked: false },
    })
  }, [pages, slotForPage, slots])

  const openEditor = useCallback(
    async (i) => {
      setSelected(i)
      if (!EDITOR) return setZoom(i)
      if (pages[i]?.map) return openLegacyMap(i)
      await ensureEditable(i)
      setEditing(i)
    },
    [ensureEditable, openLegacyMap, pages],
  )
  const openPhotoZoom = useCallback((item) => {
    if (EDITOR) {
      setEditingSpreadText(null)
      setEditingSpreadImage(item.id)
    }
    else setPhotoZoom(item)
  }, [])

  const saveBookmarks = useCallback(
    async (next) => {
      setBook((b) => ({ ...b, bookmarks: next }))
      try {
        await updateBook(bookId, { bookmarks: next })
        return true
      } catch (err) {
        setNotice(`Не удалось сохранить закладки: ${err.message}`)
        const saved = await getBook(bookId)
        if (saved) setBook(saved)
        return false
      }
    },
    [bookId],
  )

  const goToBookmark = useCallback(
    (pageId) => {
      const i = pages.findIndex((p) => p.id === pageId)
      if (i < 0 || hidden.has(i)) return
      setSelected(i)
      goToPage(i)
    },
    [pages, hidden, goToPage],
  )
  const showMapForSection = useCallback((pageId, sectionId) => {
    goToBookmark(pageId)
    setMarksOpen(false)
    setMapSectionId(sectionId)
    setMapOpen(true)
    setMapPickRequest((request) => request + 1)
  }, [goToBookmark])
  const openMapPlacement = useCallback((groupId) => {
    const targets = [leftSlot, rightSlot].flatMap((slot, side) =>
      slot?.kind === 'page' ? [{ id: slot.page.id, side }] : [],
    )
    const copies = pages.flatMap((page) => (page.items || [])
      .filter((item) => item.kind === 'map' && item.groupId === groupId)
      .map((item) => ({ pageId: page.id, item })))
    if (!copies.length || copies.some((copy) => !targets.some((target) => target.id === copy.pageId))) {
      setNotice('Страницы карты больше не находятся на одном развороте. Верните их рядом, чтобы изменить карту.')
      return
    }
    const item = copies[0].item
    if (copies.length > 1 && copies.some((copy) => targets.find((target) => target.id === copy.pageId)?.side !== copy.item.side)) {
      setNotice('Стороны разворота с картой изменились. Верните страницы на прежние места, чтобы изменить карту.')
      return
    }
    const selectedTargets = targets.filter((target) => copies.some((copy) => copy.pageId === target.id))
    const sideShift = selectedTargets[0].side - item.side
    setEditing(null)
    setMapPlacement({
      groupId,
      pages: selectedTargets,
      existing: true,
      value: { frame: { ...item.frame, x: item.frame.x + sideShift / 2 }, map: item.map, locked: !!item.locked },
    })
  }, [leftSlot, pages, rightSlot])
  const saveSectionLocation = useCallback(async (location) => {
    if (mapSection && book) {
      const next = (book.bookmarks || []).map((bookmark) =>
        bookmark.id === mapSection.id ? { ...bookmark, ...location } : bookmark,
      )
      if (!await saveBookmarks(next)) throw new Error('Не удалось сохранить место. Проверьте уведомление и повторите попытку.')
      setMapSectionId(null)
      return
    }
    const targets = activePages.map((index) => pages[index]).filter(Boolean)
    if (!targets.length) throw new Error('На текущем развороте нет страницы для привязки места.')
    try {
      await updatePagesLocation(targets.map((page) => page.id), location)
      setPages((previous) => previous.map((page) => targets.some((target) => target.id === page.id)
        ? { ...page, ...location }
        : page))
    } catch (error) {
      setNotice(`Не удалось сохранить локацию: ${error.message}`)
      throw error
    }
  }, [activePages, book, mapSection, pages, saveBookmarks])

  const saveItems = useCallback(async (pageId, items) => {
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, items } : p)))
    await updatePage(pageId, { items })
  }, [])

  const removePages = async () => {
    if (deleting || ask?.type !== 'deletePages') return
    setDeleting(true)
    let removed = false
    try {
      await deletePages(bookId, ask.pages)
      removed = true
      const fresh = await reload()
      const nextHidden = hiddenPageIndexes(sectionsFor(book.bookmarks || [], fresh))
      const available = fresh.map((_, i) => i).filter((i) => !nextHidden.has(i))
      const anchor = ask.pages[0].number - 1
      const next = available.find((i) => i >= anchor) ?? available.at(-1)
      setEditingSpreadImage(null)
      setEditingSpreadText(null)
      if (next === undefined) goTo(0, { instant: true })
      else {
        setSelected(next)
        setPendingPage(next)
      }
      setAsk(null)
    } catch (error) {
      if (removed) setAsk(null)
      setNotice(removed
        ? `Страницы удалены, но не удалось обновить книгу: ${error.message}`
        : `Не удалось удалить страницы: ${error.message}`)
    } finally {
      setDeleting(false)
    }
  }

  const commitRename = async (value) => {
    setRenaming(false)
    const title = value.trim() || 'Без названия'
    if (title !== book.title) setBook(await updateBook(bookId, { title }))
  }

  if (loading) return <p className="muted center">Загружаем…</p>
  if (!book) {
    return (
      <div className="empty">
        <p>Скетчбук не найден.</p>
        <button className="btn" onClick={onBack}>
          На полку
        </button>
      </div>
    )
  }

  // клик по половине разворота: обложку открываем, страницу рассматриваем крупно
  const onStageClick = (e) => {
    if (wasDragged() || !pages.length) return
    const mapGroup = e.target.closest?.('[data-map-group]')?.dataset.mapGroup
    if (EDITOR && mapGroup) {
      openMapPlacement(mapGroup)
      return
    }
    const rect = stageRef.current.getBoundingClientRect()
    const slot = e.clientX < rect.left + rect.width / 2 ? leftSlot : rightSlot
    if (slot?.kind === 'page') {
      const page = pages[slot.index]
      const pageContent = [...stageRef.current.querySelectorAll('[data-page-id]')]
        .find((element) => element.dataset.pageId === page.id)
      const pageBounds = pageContent?.getBoundingClientRect()
      const pageItems = [...(pageContent?.querySelectorAll('[data-item-id]') || [])]
      const itemUnderPoint = page?.items?.slice().reverse().find((item) => {
        if (item.kind === 'map') {
          if (!pageBounds || e.clientX < pageBounds.left || e.clientX > pageBounds.right ||
              e.clientY < pageBounds.top || e.clientY > pageBounds.bottom) return false
          const frame = mapItemFrame(item)
          return e.clientX >= pageBounds.left + frame.x * pageBounds.width &&
            e.clientX <= pageBounds.left + (frame.x + frame.w) * pageBounds.width &&
            e.clientY >= pageBounds.top + frame.y * pageBounds.height &&
            e.clientY <= pageBounds.top + (frame.y + frame.h) * pageBounds.height
        }
        if (!EDITOR && (item.kind === 'text' || isPageBackgroundImage(item))) return false
        const element = pageItems.find((node) => node.dataset.itemId === item.id)
        if (!element) return false
        const bounds = element.getBoundingClientRect()
        return (
          e.clientX >= bounds.left &&
          e.clientX <= bounds.right &&
          e.clientY >= bounds.top &&
          e.clientY <= bounds.bottom
        )
      })
      if (itemUnderPoint?.kind === 'map' && EDITOR) {
        openMapPlacement(itemUnderPoint.groupId)
        return
      }
      if (itemUnderPoint?.kind === 'text' && EDITOR) {
        setEditingSpreadImage(null)
        setEditingSpreadText({ pageId: page.id, id: itemUnderPoint.id, initiallyEditing: false })
        return
      }
      if (itemUnderPoint && itemUnderPoint.kind !== 'map') {
        openPhotoZoom(itemUnderPoint)
        return
      }
    }
    if (slot?.kind === 'cover') step(1)
    else if (slot?.kind === 'page') openEditor(slot.index)
  }

  const moveEditing = async (d) => {
    if (editing === null) return
    const next = adjacentPage(editing, d)
    if (next === undefined) return
    setSelected(next)
    goToPage(next)
    if (pages[next]?.map) {
      setEditing(null)
      openLegacyMap(next)
      return
    }
    await ensureEditable(next)
    setEditing(next)
  }

  // Лицо, которое сейчас смотрит на зрителя: слева — оборот листа index-1,
  // справа — лицо листа index. Им и достаётся полный снимок.
  const full = (i, side) => {
    if (wide) return Math.abs(i - index) <= 1
    return (i === index - 1 && side === 'back') || (i === index && side === 'front')
  }

  const from = Math.max(0, index - WINDOW)
  const to = Math.min(leaves - 1, index + WINDOW)
  const visibleLeaves = []
  for (let i = from; i <= to; i++) visibleLeaves.push(i)
  // Лист с закладкой нужен и далеко от разворота: у настоящей книжки стикер
  // торчит из обреза, даже если его страница в самой глубине. Такой лист
  // стоит без картинок — его всё равно не видно, кроме краешка со стикером.
  for (const m of marks) {
    if ((m.leaf < from || m.leaf > to) && !visibleLeaves.includes(m.leaf)) visibleLeaves.push(m.leaf)
  }

  /*
   * Закладки — ленточки, как ляссе в книгах: узкая полоска торчит из обреза,
   * название на ней пишется поперёк, кончик раздвоен. Идут столбиком вдоль
   * обреза по порядку страниц; если закладок больше, чем помещается,
   * ленточки сближаются, но не ложатся одна на другую целиком.
   *
   * Длина — под название, но не дальше края экрана: на телефоне по бокам
   * разворота места почти нет, и там название сокращается.
   */
  const ribbonH = Math.max(14, Math.min(20, Math.round(box.h * 0.075)))
  const ribbonFont = Math.round(ribbonH * 0.58 * 10) / 10
  const ribbonTop = Math.round(box.h * 0.06)
  const room = Math.max(30, Math.floor(((box.stage || 0) - box.w * 2) / 2) - 10)
  const ribbonStep = (() => {
    const free = box.h - ribbonTop * 2 - ribbonH
    const step = ribbonH + 3
    if (marks.length < 2 || (marks.length - 1) * step <= free) return step
    return Math.max(ribbonH * 0.55, free / (marks.length - 1))
  })()
  const tabPlace = new Map(
    marks.map((m, k) => [
      m.id,
      {
        top: ribbonTop + k * ribbonStep,
        height: ribbonH,
        width: Math.min(room, Math.round(labelLength(m.title, ribbonFont) + 26)) + 6,
      },
    ]),
  )

  const aspect = book.widthMm / book.heightMm
  const spreadPages = [leftSlot, rightSlot].flatMap((slot, side) =>
    slot?.kind === 'page' ? [{ id: slot.page.id, side, page: slot.page }] : [])
  const textPage = spreadPages.find((entry) => entry.id === editingSpreadText?.pageId)
  const textItem = textPage?.page.items?.find((item) => item.id === editingSpreadText?.id && item.kind === 'text')
  const drafts = []
  for (const { page, side } of spreadPages) {
    for (const item of page.items || []) {
      if ((item.spreadDraft || item.id === editingSpreadImage) && !drafts.some((draft) => draft.id === item.id)) {
        drafts.push({ ...item, x: item.x + side })
      }
    }
  }

  return (
    <div
      className={'book-screen' + (dropping ? ' dropping' : '') + (EDITOR && drafts.length && !textItem ? ' has-spread-drafts' : '')}
      onDragOver={(e) => {
        e.preventDefault()
        if (EDITOR) setDropping(true)
      }}
      onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget) || setDropping(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDropping(false)
        if (EDITOR && e.dataTransfer?.files?.length) addPagesFromImages(e.dataTransfer.files)
      }}
    >
      <header className="topbar">
        <button className="link-btn" onClick={onBack}>
          ← Полка
        </button>
        {!EDITOR ? (
          <span className="book-name book-name-static">{book.title}</span>
        ) : renaming ? (
          <input
            className="book-name-input"
            defaultValue={book.title}
            autoFocus
            maxLength={80}
            onBlur={(e) => commitRename(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.target.blur()
              if (e.key === 'Escape') setRenaming(false)
            }}
          />
        ) : (
          <button className="book-name" onClick={() => setRenaming(true)} title="Переименовать">
            {book.title}
          </button>
        )}
        <div className="topbar-right">
          {pages.length > 0 && (
            <span className="counter">
              {activePages.length
                ? activePages.map((p) => p + 1).join('–')
                : index === 0
                  ? 'обложка'
                  : 'задняя обложка'}{' '}
              / {pages.length}
            </span>
          )}
          <div className="book-toolbar">
            <div className="toolbar-group">
              {pages.length > 0 && (
                <button
                  type="button"
                  className={'tool-button' + (mapOpen ? ' is-active' : '')}
                  aria-pressed={mapOpen}
                  onClick={() => {
                    setMapSectionId(null)
                    setMapOpen((value) => !value)
                  }}
                  title="Показать карту раздела"
                >
                  <span>Карта</span>
                </button>
              )}
              {EDITOR && (
                <button
                  className={'tool-button' + (marksOpen ? ' is-active' : '')}
                  data-bookmarks-toggle
                  aria-pressed={marksOpen}
                  onClick={() => setMarksOpen((v) => !v)}
                  disabled={!pages.length}
                >
                  <ToolIcon name="bookmark" />
                  <span>Закладки{sections.length ? ` · ${sections.length}` : ''}</span>
                </button>
              )}
            </div>

            {EDITOR && (
              <>
                <span className="toolbar-divider" aria-hidden="true" />
                <div className="add-menu" ref={addMenuRef}>
                  <button
                    type="button"
                    className="tool-button tool-button-primary"
                    aria-haspopup="dialog"
                    aria-expanded={addMenuOpen}
                    aria-controls="book-add-popover"
                    onClick={() => setAddMenuOpen((v) => !v)}
                  >
                    <ToolIcon name="plus" />
                    <span>Добавить</span>
                    <ToolIcon name="chevron" className="tool-icon tool-chevron" />
                  </button>
                  <div
                    className="add-popover"
                    id="book-add-popover"
                    role="dialog"
                    aria-label="Добавить в скетчбук"
                    hidden={!addMenuOpen}
                  >
                    <div className="add-options">
                      <button
                        type="button"
                        className="add-card"
                        disabled={(pages.length > 0 && !visiblePages.length) || !!pages[selected]?.map}
                        onClick={() => {
                          setAddMenuOpen(false)
                          pageFileRef.current?.click()
                        }}
                      >
                        <span className="add-illustration"><AddIllustration kind="page" /></span>
                        <span className="add-card-title">Изображения</span>
                        <span className="add-card-caption">Разместить на развороте</span>
                      </button>
                      <button
                        type="button"
                        className="add-card"
                        disabled={(pages.length > 0 && !visiblePages.length) ||
                          (activePages.length === 2 && activePages.some((index) => pages[index]?.map))}
                        onClick={() => {
                          setAddMenuOpen(false)
                          spreadFileRef.current?.click()
                        }}
                      >
                        <span className="add-illustration"><AddIllustration kind="spread" /></span>
                        <span className="add-card-title">На разворот</span>
                        <span className="add-card-caption">Одно изображение на две страницы</span>
                      </button>
                      <button
                        type="button"
                        className="add-card"
                        disabled={pages.length > 0 && !visiblePages.length}
                        onClick={() => {
                          setAddMenuOpen(false)
                          addTextToSpread()
                        }}
                      >
                        <span className="add-illustration"><AddIllustration kind="text" /></span>
                        <span className="add-card-title">Текст</span>
                        <span className="add-card-caption">Добавить подпись на разворот</span>
                      </button>
                      <button
                        type="button"
                        className="add-card"
                        onClick={() => {
                          setAddMenuOpen(false)
                          setAsk({ type: 'blanks' })
                        }}
                      >
                        <span className="add-illustration"><AddIllustration kind="stack" /></span>
                        <span className="add-card-title">Пустые страницы</span>
                        <span className="add-card-caption">Создать листы для заполнения</span>
                      </button>
                      <button
                        type="button"
                        className="add-card"
                        disabled={pages.length > 0 && !visiblePages.length}
                        onClick={() => {
                          setAddMenuOpen(false)
                          addMapPage()
                        }}
                      >
                        <span className="add-illustration"><AddIllustration kind="map" /></span>
                        <span className="add-card-title">Карта</span>
                        <span className="add-card-caption">Разместить на странице или развороте</span>
                      </button>
                    </div>
                    <button
                      type="button"
                      className="add-insert"
                      onClick={() => {
                        setAddMenuOpen(false)
                        setAsk({ type: 'insertBlanks' })
                      }}
                    >
                      <ToolIcon name="insert" />
                      <span>Вставить страницы после разворота</span>
                    </button>
                  </div>
                </div>
                <ActionsMenu
                  key={activePages.map((i) => pages[i].id).join(':')}
                  label="Действия разворота"
                  buttonText="Разворот ⋯"
                  className="spread-actions"
                  actions={[{
                    label: 'Удалить разворот',
                    disabled: activePages.length !== 2,
                    title: activePages.length !== 2 ? 'На развороте должны быть две видимые страницы' : undefined,
                    onClick: () => setAsk({
                      type: 'deletePages',
                      pages: activePages.map((i) => ({ id: pages[i].id, number: i + 1 })),
                    }),
                  }]}
                />
                <input
                  ref={pageFileRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  multiple
                  hidden
                  disabled={pages.length > 0 && !visiblePages.length}
                  onChange={(e) => {
                    addImagesToSpread(e.target.files)
                    e.target.value = ''
                  }}
                />
                <input
                  ref={spreadFileRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  multiple
                  hidden
                  disabled={pages.length > 0 && !visiblePages.length}
                  onChange={(e) => {
                    addSpreadImages(e.target.files)
                    e.target.value = ''
                  }}
                />
              </>
            )}

            <span className="toolbar-divider" aria-hidden="true" />
            <button className="tool-button" onClick={savePdf} disabled={!visiblePages.length} title="Видимые страницы одним файлом">
              <ToolIcon name="pdf" />
              <span>PDF</span>
            </button>
            {!EDITOR ? null : sync.state === 'prompt' ? (
              <button className="tool-button" onClick={grantFolder} title={`Папка «${sync.name}»`}>
                <ToolIcon name="folder" />
                <span>Разрешить запись</span>
              </button>
            ) : sync.state !== 'none' ? (
              <span className={'sync sync-' + sync.state} title={sync.message || sync.name}>
                {sync.state === 'saved' && <ToolIcon name="check" />}
                {sync.state === 'saving'
                  ? 'Сохраняем…'
                  : sync.state === 'saved'
                    ? `Сохранено в ${sync.name}`
                    : 'Ошибка записи'}
              </span>
            ) : null}
          </div>
        </div>
      </header>

      <div className="stage" ref={stageRef} onClick={onStageClick} {...handlers}>
            {pages.length === 0 ? (
              <div className="empty stage-empty" data-no-drag>
                <p>В скетчбуке пока нет страниц.</p>
                <p className="muted">
                  Добавьте пустых страниц и наполняйте их изображениями — или перетащите картинки
                  сюда, каждая станет отдельной страницей.
                </p>
                {EDITOR && (
                  <div className="empty-actions">
                    <button className="btn btn-primary" onClick={() => setAsk({ type: 'blanks' })}>
                      Добавить страницы
                    </button>
                  </div>
                )}
              </div>
            ) : !visiblePages.length ? (
              <div className="empty stage-empty" data-no-drag>
                <p>Все разделы скрыты.</p>
                {EDITOR && <p className="muted">Откройте закладки, чтобы снова показать раздел.</p>}
              </div>
            ) : (
              <div className="spread" ref={spreadRef} style={{ width: box.w * 2, height: box.h }}>
                <div className="block block-left" ref={leftBlockRef} />
                <div className="block block-right" ref={rightBlockRef} />
                {visibleLeaves.map((i) => (
                  <div
                    key={i}
                    data-i={i}
                    className="leaf"
                    style={{ width: box.w, height: box.h, ...leafTransform(i, posRef.current) }}
                    ref={(el) => {
                      if (el) leafEls.current.set(i, el)
                      else leafEls.current.delete(i)
                    }}
                  >
                    {/* Картинки есть на каждом листе стопки — иначе листать
                        нечего. Разница только в весе: две видимые страницы
                        берут полный снимок, остальные обходятся миниатюрой
                        в пару килобайт, которая и так нужна для ленты. */}
                    <Face
                      slot={slots[i * 2]}
                      side="front"
                      book={book}
                      thumbs={!full(i, 'front')}
                      bare={i < from || i > to}
                      onPhotoClick={openPhotoZoom}
                      activeImageId={editingSpreadText?.id || editingSpreadImage}
                    />
                    <Face
                      slot={slots[i * 2 + 1]}
                      side="back"
                      book={book}
                      thumbs={!full(i, 'back')}
                      bare={i < from || i > to}
                      onPhotoClick={openPhotoZoom}
                      activeImageId={editingSpreadText?.id || editingSpreadImage}
                    />
                    {marks
                      .filter((m) => m.leaf === i)
                      .map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className="leaf-tab"
                          data-no-drag
                          title={`${m.title} — стр. ${m.page + 1}`}
                          style={{
                            ...tabPlace.get(m.id),
                            fontSize: ribbonFont,
                            '--tab': m.color,
                          }}
                          onClick={(e) => {
                            e.stopPropagation()
                            goToBookmark(m.pageId)
                          }}
                        >
                          <span className="leaf-tab-face leaf-tab-front">
                            <span className="ribbon">
                              <span>{m.title}</span>
                            </span>
                          </span>
                          <span className="leaf-tab-face leaf-tab-back">
                            <span className="ribbon">
                              <span>{m.title}</span>
                            </span>
                          </span>
                        </button>
                      ))}
                  </div>
                ))}
              </div>
            )}
            {EDITOR && !textItem && !editingSpreadImage && activePages.length > 0 && (
              <div className="page-actions-layer" style={{ width: box.w * 2, height: box.h }} data-no-drag>
                {[leftSlot, rightSlot].map((slot, side) => slot?.kind === 'page' && (
                  <ActionsMenu
                    key={slot.page.id}
                    label={`Действия страницы ${slot.number}`}
                    buttonText="⋯"
                    className={'page-actions ' + (side === 0 ? 'is-left' : 'is-right')}
                    actions={[
                      { label: 'Открыть редактор страницы', onClick: () => {
                        openEditor(slot.index).catch((error) => setNotice(`Не удалось открыть страницу: ${error.message}`))
                      } },
                      { label: `Удалить страницу ${slot.number}`, onClick: () => setAsk({
                        type: 'deletePages', pages: [{ id: slot.page.id, number: slot.number }],
                      }) },
                    ]}
                  />
                ))}
              </div>
            )}
            {EDITOR && drafts.length > 0 && !textItem && (
              <SpreadImages drafts={drafts} pages={spreadPages} aspect={aspect} width={box.w * 2} height={box.h}
                onSave={async (image, side, remove) => {
                  const copies = pages.flatMap((page) => (page.items || [])
                    .filter((item) => item.spreadDraft?.id === image.id)
                    .map((item) => ({ pageId: page.id, side: item.spreadDraft.side })))
                  if (copies.some((copy) => !spreadPages.some((page) => page.id === copy.pageId)) ||
                      (copies.length > 1 && copies.some((copy) =>
                        spreadPages.find((page) => page.id === copy.pageId)?.side !== copy.side))) {
                    throw new Error('Страницы изображения больше не находятся на прежнем развороте. Верните их рядом.')
                  }
                  const source = pages.find((page) => (page.items || [])
                    .some((item) => item.id === image.id && !item.spreadDraft))
                  if (source && !spreadPages.some((page) => page.id === source.id)) {
                    throw new Error('Страница изображения больше не находится на этом развороте.')
                  }
                  await saveSpreadImage(spreadPages, image, side, remove, source?.id)
                  if (remove) setEditingSpreadImage(null)
                  else setEditingSpreadImage(image.id)
                  await reload()
                }}
                onDeselect={() => setEditingSpreadImage(null)}
                onError={(error) => setNotice(`Не удалось сохранить изображение: ${error.message}`)} />
            )}
            {EDITOR && textItem && (
              <SpreadText key={`${textPage.id}:${textItem.id}`} item={textItem} page={textPage}
                pages={spreadPages} aspect={aspect} width={box.w * 2} height={box.h}
                initiallyEditing={editingSpreadText.initiallyEditing}
                onSave={async (item, targetId, remove, front) => {
                  await saveSpreadText(textPage.id, targetId, item, remove, front)
                  if (remove) setEditingSpreadText(null)
                  else if (targetId !== textPage.id) {
                    setEditingSpreadText({ pageId: targetId, id: item.id, initiallyEditing: false })
                  }
                  await reload()
                }}
                onClose={() => setEditingSpreadText(null)}
                onError={(error) => setNotice(`Не удалось сохранить текст: ${error.message}`)} />
            )}
          </div>

          {visiblePages.length > 0 && (
            <p className="stage-hint">
              {EDITOR
                ? 'Выберите изображение или текст для правки на развороте'
                : 'Коснитесь страницы или фотографии, чтобы рассмотреть её крупно'}
            </p>
          )}

          {visiblePages.length > 0 && (
            <PageRail
              pages={pages}
              hidden={hidden}
              active={activePages}
              selected={selected}
              aspect={aspect}
              onPick={pickPage}
            />
          )}

      {preload && (
        <div className="toast toast-progress">
          <span>
            Загружаем книжку… {preload.done} / {preload.total}
          </span>
          <span className="progress">
            <span style={{ width: `${Math.round((preload.done / preload.total) * 100)}%` }} />
          </span>
        </div>
      )}
      {importing && (
        <div className="toast">
          {importing.label || 'Обрабатываем изображения'}… {importing.done} / {importing.total}
        </div>
      )}
      {dropping && <div className="drop-hint">Отпустите — каждая картинка станет страницей</div>}
      {notice && (
        <button className="toast toast-warn" onClick={() => setNotice(null)}>
          {notice}
        </button>
      )}

      {EDITOR && marksOpen && (
        <BookmarksPanel
          bookmarks={book.bookmarks || []}
          pages={pages}
          current={selected}
          onChange={saveBookmarks}
          onGo={goToBookmark}
          onShowMap={showMapForSection}
          onClose={() => setMarksOpen(false)}
        />
      )}

      {mapOpen && (
        <MapLens
          section={mapTarget}
          sections={mapLocations}
          onClose={() => { setMapOpen(false); setMapSectionId(null) }}
          onGoSection={(pageId) => { setMapSectionId(null); goToBookmark(pageId) }}
          onSaveLocation={saveSectionLocation}
          pickRequest={mapPickRequest}
          editable={EDITOR}
          targetType={mapSection ? 'section' : 'spread'}
        />
      )}

      {zoom !== null && (
        <PageZoom
          pages={pages}
          index={zoom}
          canPrev={adjacentPage(zoom, -1) !== undefined}
          canNext={adjacentPage(zoom, 1) !== undefined}
          aspect={aspect}
          onMove={(d) => {
            const next = adjacentPage(zoom, d)
            if (next === undefined) return
            setZoom(next)
            setSelected(next)
            goToPage(next)
          }}
          onClose={() => setZoom(null)}
        />
      )}

      {photoZoom && <PhotoZoom item={photoZoom} onClose={() => setPhotoZoom(null)} />}

      {mapPlacement && (
        <MapPlacementEditor
          placement={mapPlacement}
          pages={pages}
          aspect={aspect}
          onClose={() => setMapPlacement(null)}
          onSave={async (value) => {
            await saveMapGroup(mapPlacement.pages, mapPlacement.groupId, value, mapPlacement.legacyPageId)
            await reload()
            setMapPlacement(null)
          }}
        />
      )}

      {editing !== null && pages[editing] && (
        <PageEditor
          page={pages[editing]}
          number={editing + 1}
          total={pages.length}
          aspect={aspect}
          canPrev={adjacentPage(editing, -1) !== undefined}
          canNext={adjacentPage(editing, 1) !== undefined}
          busy={!!importing}
          onMove={moveEditing}
          onClose={() => setEditing(null)}
          onChange={saveItems}
          onAddImage={(files) => addImagesToPage(files, editing)}
          onEditMap={openMapPlacement}
        />
      )}

      {ask?.type === 'blanks' && (
        <NumberAsk
          title="Добавить страницы"
          hint={`Пустые страницы формата ${book.widthMm}×${book.heightMm} мм — их можно наполнять изображениями.`}
          presets={[2, 8, 24, 48]}
          initial={8}
          onCancel={() => setAsk(null)}
          onSubmit={(n) => {
            setAsk(null)
            addBlanks(n)
          }}
        />
      )}

      {ask?.type === 'insertBlanks' && (
        <NumberAsk
          title="Вставить страницы после разворота"
          hint={`Новые пустые страницы формата ${book.widthMm}×${book.heightMm} мм появятся после открытого разворота. Чётное количество сохранит прежние пары страниц.`}
          presets={[2, 4, 8]}
          initial={2}
          submitLabel="Вставить"
          onCancel={() => setAsk(null)}
          onSubmit={(n) => {
            setAsk(null)
            insertBlanksAfterSpread(n)
          }}
        />
      )}

      {ask?.type === 'deletePages' && (() => {
        const impact = pageDeletionImpact(pages, book.bookmarks || [], ask.pages.map((page) => page.id))
        const numbers = ask.pages.map((page) => page.number).join(' и ')
        return <Confirm
          title={ask.pages.length === 2 ? `Удалить разворот: страницы ${numbers}?` : `Удалить страницу ${numbers}?`}
          text={<>
            {ask.pages.length === 2
              ? 'Страницы и всё, что на них размещено, будут удалены безвозвратно.'
              : 'Страница и всё, что на ней размещено, будут удалены безвозвратно.'}
            {impact.hasMap && (impact.partialMap
              ? ' На странице есть часть карты; другая часть останется на соседней странице.'
              : ' На удаляемых страницах есть карта.')}
            {impact.splitMap && ' Другая карта разделится между разворотами.'}
            {impact.shiftsSpreads && ' Последующие страницы изменят положение на разворотах.'}
            {impact.affectsBookmarks && ' Границы закладок на этих страницах изменятся или перестанут отображаться.'}
          </>}
          busy={deleting}
          onCancel={() => { if (!deleting) setAsk(null) }}
          onConfirm={removePages}
        />
      })()}
    </div>
  )
}

function ActionsMenu({ label, buttonText, className, actions }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    const outside = (event) => {
      if (!ref.current?.contains(event.target)) setOpen(false)
    }
    const escape = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div className={'actions-menu ' + className} ref={ref} data-no-drag onClick={(event) => event.stopPropagation()}>
      <button type="button" className={className.startsWith('page-actions') ? 'page-actions-trigger' : 'tool-button'}
        aria-label={label} aria-expanded={open} title={label} onClick={() => setOpen((value) => !value)}>
        {buttonText}
      </button>
      {open && <div className="actions-popover" role="group" aria-label={label}>
        {actions.map((action) => (
          <div key={action.label}>
            <button type="button" disabled={action.disabled} title={action.title}
              onClick={() => { setOpen(false); action.onClick() }}>
              {action.label}
            </button>
            {action.disabled && action.title && <p className="actions-help">{action.title}.</p>}
          </div>
        ))}
      </div>}
    </div>
  )
}

// Длина подписи на ленточке — меряем настоящими буквами.
let labelCtx = null
function labelLength(text, size = 10) {
  if (!labelCtx) labelCtx = document.createElement('canvas').getContext('2d')
  const family = getComputedStyle(document.body).fontFamily.replace('-apple-system', 'system-ui')
  labelCtx.font = `600 ${size}px ${family}`
  return labelCtx.measureText(text || '').width + (text || '').length * size * 0.02
}

function Face({ slot, side, book, thumbs = false, bare = false, onPhotoClick, activeImageId }) {
  const kind = slot?.kind ?? 'empty'
  const isCover = kind === 'cover' || kind === 'backcover'
  return (
    <div
      className={`face face-${side} face-${kind}`}
      style={isCover ? { background: book.coverColor } : undefined}
    >
      {kind === 'cover' && <BookCover book={book} />}
      {kind === 'page' && !bare && (
        <PageContent
          page={slot.page}
          number={slot.number}
          side={side === 'front' ? 'right' : 'left'}
          activeImageId={activeImageId}
          thumbs={thumbs}
          onPhotoClick={onPhotoClick}
          /* лист стопки может быть повёрнут от зрителя, и «ленивая» загрузка
             отложила бы его до поворота — то есть ровно до того мгновения,
             когда картинка и нужна */
          eager
        />
      )}
      <div className="face-gutter" />
      <div className="face-turn" />
    </div>
  )
}

function ToolIcon({ name, className = 'tool-icon' }) {
  const shapes = {
    bookmark: <path d="M7 4.5h10v15l-5-3.2-5 3.2z" />,
    grid: (
      <>
        <rect x="4" y="4" width="6.5" height="6.5" rx="1" />
        <rect x="13.5" y="4" width="6.5" height="6.5" rx="1" />
        <rect x="4" y="13.5" width="6.5" height="6.5" rx="1" />
        <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" />
      </>
    ),
    plus: (
      <>
        <path d="M12 5v14M5 12h14" />
      </>
    ),
    chevron: <path d="m6 9 6 6 6-6" />,
    insert: (
      <>
        <path d="M5 4.5h9l3 3v5M14 4.5v3h3" />
        <path d="M5 4.5v15h7" />
        <path d="M17 14v7M13.5 17.5h7" />
      </>
    ),
    pdf: (
      <>
        <path d="M6 3.5h8l4 4v13H6z" />
        <path d="M14 3.5v4h4M9 12h6M9 15h6" />
      </>
    ),
    folder: (
      <>
        <path d="M3.5 7h7l2 2h8v10h-17z" />
        <path d="M3.5 7V5h7l2 2" />
      </>
    ),
    check: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="m8 12 2.5 2.5L16 9" />
      </>
    ),
  }
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {shapes[name]}
    </svg>
  )
}

function AddIllustration({ kind }) {
  return (
    <svg viewBox="0 0 64 52" aria-hidden="true" focusable="false">
      {kind === 'page' ? (
        <>
          <path d="M18 4h23l7 7v36H18z" />
          <path d="M41 4v8h7" />
          <circle className="illustration-fill" cx="39" cy="20" r="3" />
          <path className="illustration-fill" d="m23 40 9-11 5 6 4-4 7 9z" />
          <path d="m23 40 9-11 5 6 4-4 7 9z" />
        </>
      ) : kind === 'spread' ? (
        <>
          <path d="M5 9c9-3 17-2 27 2 10-4 18-5 27-2v34c-9-3-17-2-27 2-10-4-18-5-27-2z" />
          <path d="M32 11v34" />
          <path d="m9 35 9-10 5 5 5-7 4 5m5 7 6-9 5 5 5-7 5 11" />
          <circle className="illustration-fill" cx="24" cy="18" r="2.5" />
          <circle className="illustration-fill" cx="49" cy="18" r="2.5" />
        </>
      ) : kind === 'text' ? (
        <>
          <path d="M12 12h40M32 12v30M24 42h16" />
          <path d="M12 12v7M52 12v7" />
        </>
      ) : kind === 'map' ? (
        <>
          <path d="m6 11 17-5 18 5 17-5v35l-17 5-18-5-17 5zM23 6v35M41 11v35" />
          <circle cx="32" cy="23" r="4" />
          <path d="M32 27v6" />
        </>
      ) : (
        <>
          <path d="M17 12h37v34H17z" />
          <path d="M12 8h37v34M7 4h37v34" />
        </>
      )}
    </svg>
  )
}
