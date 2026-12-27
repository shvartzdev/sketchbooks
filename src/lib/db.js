import { spreadImageItems } from './spreadImages.js'

// Локальное хранилище: IndexedDB. Никакого сервера — всё живёт в браузере.
const DB_NAME = 'sketchbooks'
const DB_VERSION = 2

let dbPromise = null

function openDB() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'id' })
      }
      // папка на диске, привязанная к приложению: сюда всё сохраняется само
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' })
      }
      if (!db.objectStoreNames.contains('pages')) {
        const pages = db.createObjectStore('pages', { keyPath: 'id' })
        pages.createIndex('bookId', 'bookId')
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

function tx(store, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(store, mode)
        const result = fn(t.objectStore(store))
        t.oncomplete = () => resolve(result && result.__box ? result.__value : result)
        t.onerror = () => reject(t.error)
        t.onabort = () => reject(t.error)
      }),
  )
}

function reqValue(request) {
  const box = { __box: true, __value: undefined }
  request.onsuccess = () => {
    box.__value = request.result
  }
  return box
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36)

/* ---------- скетчбуки ---------- */

// Место книжки на стене — полка и позиция на ней; расставляет хозяин.
// У книжек, заведённых до этого, места нет — тогда встают по времени создания.
export async function listBooks() {
  const books = await tx('books', 'readonly', (s) => reqValue(s.getAll()))
  return books.sort(
    (a, b) =>
      (a.shelf ?? 0) - (b.shelf ?? 0) || (a.order ?? a.createdAt) - (b.order ?? b.createdAt),
  )
}

export async function getBook(id) {
  return tx('books', 'readonly', (s) => reqValue(s.get(id)))
}

export async function createBook({ title, widthMm, heightMm, coverColor, year }) {
  const now = Date.now()
  const book = {
    id: uid(),
    order: now, // новая книжка встаёт в конец полки
    title: title || 'Без названия',
    widthMm,
    heightMm,
    coverColor,
    year: year ?? null, // с какого года рисунки — показывается на корешке
    createdAt: now,
    updatedAt: now,
  }
  await tx('books', 'readwrite', (s) => s.put(book))
  return book
}

export async function updateBook(id, patch) {
  const book = await getBook(id)
  if (!book) return null
  const next = { ...book, ...patch, updatedAt: Date.now() }
  await tx('books', 'readwrite', (s) => s.put(next))
  return next
}

export async function deleteBook(id) {
  const pages = await listPages(id)
  await tx('pages', 'readwrite', (s) => {
    pages.forEach((p) => s.delete(p.id))
  })
  await tx('books', 'readwrite', (s) => s.delete(id))
}

// Пометить папку как «не возвращать». Нужно только когда её не удалось стереть
// с диска: обычно удаление книжки уносит папку с собой, и тогда помечать нечего,
// иначе заново собранная книжка с тем же именем не смогла бы попасть на полку.
export async function forgetSlug(slug) {
  if (!slug) return
  const forgotten = (await getMeta('forgotten')) || []
  if (!forgotten.includes(slug)) await setMeta('forgotten', [...forgotten, slug])
}

/* ---------- страницы ---------- */

export async function listPages(bookId) {
  const db = await openDB()
  const all = await new Promise((resolve, reject) => {
    const t = db.transaction('pages', 'readonly')
    const req = t.objectStore('pages').index('bookId').getAll(bookId)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return all.sort((a, b) => a.order - b.order)
}

// Страница — это холст: необязательная подложка плюс список размещённых изображений.
function makePages(bookId, items, startOrder) {
  return items.map((item, i) => ({
    id: uid(),
    bookId,
    order: startOrder + i,
    blob: item.blob ?? null,
    thumb: item.thumb ?? null,
    w: item.w ?? null,
    h: item.h ?? null,
    items: item.items ?? [],
    locationName: item.locationName ?? '',
    lat: Number.isFinite(item.lat) ? item.lat : null,
    lon: Number.isFinite(item.lon) ? item.lon : null,
    ...(item.map ? { map: item.map } : {}),
    ...(item.localVideos?.length ? { localVideos: item.localVideos } : {}),
    note: '',
    createdAt: Date.now(),
  }))
}

export async function addPages(bookId, items) {
  const existing = await listPages(bookId)
  const startOrder = existing.length ? existing[existing.length - 1].order + 1 : 0
  const created = makePages(bookId, items, startOrder)
  await tx('pages', 'readwrite', (s) => {
    created.forEach((p) => s.put(p))
  })
  await updateBook(bookId, {})
  return created
}

export async function insertPages(bookId, index, items) {
  const db = await openDB()
  const requestedIndex = Number.isFinite(index) ? Math.floor(index) : 0
  let created = []

  await new Promise((resolve, reject) => {
    const t = db.transaction(['pages', 'books'], 'readwrite')
    const pages = t.objectStore('pages')
    const req = pages.index('bookId').getAll(bookId)

    req.onsuccess = () => {
      const existing = req.result.sort((a, b) => a.order - b.order)
      const at = Math.max(0, Math.min(existing.length, requestedIndex))
      created = makePages(bookId, items, at)
      const ordered = [...existing.slice(0, at), ...created, ...existing.slice(at)]
      ordered.forEach((page, order) => pages.put({ ...page, order }))

      const books = t.objectStore('books')
      const bookReq = books.get(bookId)
      bookReq.onsuccess = () => {
        if (bookReq.result) books.put({ ...bookReq.result, updatedAt: Date.now() })
      }
    }

    t.oncomplete = resolve
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })

  return created
}

export async function updatePage(id, patch) {
  const page = await tx('pages', 'readonly', (s) => reqValue(s.get(id)))
  if (!page) return null
  const next = { ...page, ...patch }
  await tx('pages', 'readwrite', (s) => s.put(next))
  return next
}

export async function updatePagesLocation(ids, location) {
  const db = await openDB()
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readwrite')
    const store = transaction.objectStore('pages')
    let missing = false
    for (const id of ids) {
      const request = store.get(id)
      request.onsuccess = () => {
        if (!request.result) {
          missing = true
          transaction.abort()
          return
        }
        store.put({ ...request.result, ...location })
      }
    }
    transaction.oncomplete = resolve
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error(missing ? 'Страница не найдена.' : 'Не удалось сохранить локацию.'))
  })
}

export async function saveMapGroup(pageIds, groupId, value, legacyPageId = null) {
  const db = await openDB()
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readwrite')
    const store = transaction.objectStore('pages')
    let missing = false
    for (const { id, side } of pageIds) {
      const request = store.get(id)
      request.onsuccess = () => {
        if (!request.result) {
          missing = true
          transaction.abort()
          return
        }
        const page = request.result
        const prior = (page.items || []).find((item) => item.kind === 'map' && item.groupId === groupId)
        const item = value && { ...value, id: prior?.id || uid(), kind: 'map', groupId, side }
        const items = !value
          ? (page.items || []).filter((entry) => entry !== prior)
          : prior
            ? page.items.map((entry) => entry === prior ? item : entry)
            : [...(page.items || []), item]
        store.put({ ...page, ...(id === legacyPageId ? { map: null } : {}), items })
      }
    }
    transaction.oncomplete = resolve
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error(missing ? 'Страница не найдена.' : 'Не удалось сохранить карту.'))
  })
}

export async function saveSpreadImage(pageIds, image, targetSide = null, remove = false, sourcePageId = null, front = false) {
  const db = await openDB()
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readwrite')
    const store = transaction.objectStore('pages')
    for (const { id, side } of pageIds) {
      const request = store.get(id)
      request.onsuccess = () => {
        const page = request.result
        if (!page) {
          transaction.abort()
          return
        }
        const items = spreadImageItems(page.items, image, side, targetSide, remove, id === sourcePageId, front)
        store.put({ ...page, items })
      }
    }
    transaction.oncomplete = resolve
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error('Не удалось сохранить изображение: страница не найдена.'))
  })
}

export async function saveSpreadText(sourceId, targetId, item, remove = false, front = false) {
  const db = await openDB()
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readwrite')
    const store = transaction.objectStore('pages')
    const ids = [...new Set([sourceId, targetId])]
    const pages = new Map()
    let failure = 'Не удалось сохранить текст.'
    for (const id of ids) {
      const request = store.get(id)
      request.onsuccess = () => {
        if (!request.result) {
          failure = 'Страница текста не найдена.'
          transaction.abort()
          return
        }
        pages.set(id, request.result)
        if (pages.size !== ids.length) return
        const source = pages.get(sourceId)
        const target = pages.get(targetId)
        if (!(source.items || []).some((entry) => entry.id === item.id && entry.kind === 'text')) {
          failure = 'Текст больше не найден на странице.'
          transaction.abort()
          return
        }
        if (sourceId !== targetId && target.map) {
          failure = 'На старую страницу карты нельзя перенести текст.'
          transaction.abort()
          return
        }
        if (sourceId !== targetId && (target.items || []).some((entry) => entry.id === item.id)) {
          failure = 'На другой странице уже есть элемент с таким идентификатором.'
          transaction.abort()
          return
        }
        if (sourceId === targetId) {
          const rest = source.items.filter((entry) => entry.id !== item.id)
          const items = remove ? rest : front
            ? [...rest, item]
            : source.items.map((entry) => entry.id === item.id ? item : entry)
          store.put({ ...source, items })
        } else {
          store.put({ ...source, items: source.items.filter((entry) => entry.id !== item.id) })
          if (!remove) store.put({ ...target, items: [...(target.items || []), item] })
        }
      }
    }
    transaction.oncomplete = resolve
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error(failure))
  })
}

export async function addPageText(pageId, item) {
  const db = await openDB()
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readwrite')
    const store = transaction.objectStore('pages')
    let failure = 'Не удалось добавить текст.'
    const request = store.get(pageId)
    request.onsuccess = () => {
      const page = request.result
      if (!page || page.map || (page.items || []).some((entry) => entry.id === item.id)) {
        failure = !page ? 'Страница не найдена.' : page.map
          ? 'На старую страницу карты нельзя добавить текст.'
          : 'Элемент с таким идентификатором уже существует.'
        transaction.abort()
        return
      }
      store.put({ ...page, items: [...(page.items || []), item] })
    }
    transaction.oncomplete = resolve
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error(failure))
  })
}

export async function deletePages(bookId, targets) {
  const ids = targets.map((target) => target.id)
  if (!ids.length || new Set(ids).size !== ids.length) throw new Error('Не выбраны страницы для удаления.')
  const db = await openDB()
  await new Promise((resolve, reject) => {
    const transaction = db.transaction('pages', 'readwrite')
    const store = transaction.objectStore('pages')
    let failure = 'Не удалось удалить страницы.'
    const request = store.index('bookId').getAll(bookId)
    request.onsuccess = () => {
      const pages = request.result.sort((a, b) => a.order - b.order)
      if (targets.some((target) => !Number.isInteger(target.number) || pages[target.number - 1]?.id !== target.id)) {
        failure = 'Страницы изменились. Ничего не удалено; обновите книгу и проверьте номера.'
        transaction.abort()
        return
      }
      ids.forEach((id) => store.delete(id))
    }
    transaction.oncomplete = resolve
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error || new Error(failure))
  })
}

// Перестановка страниц: принимает массив id в нужном порядке.
export async function reorderPages(ids) {
  const db = await openDB()
  await new Promise((resolve, reject) => {
    const t = db.transaction('pages', 'readwrite')
    const store = t.objectStore('pages')
    ids.forEach((id, i) => {
      const get = store.get(id)
      get.onsuccess = () => {
        const page = get.result
        if (page) store.put({ ...page, order: i })
      }
    })
    t.oncomplete = resolve
    t.onerror = () => reject(t.error)
  })
}

export async function estimateUsage() {
  if (!navigator.storage?.estimate) return null
  const { usage, quota } = await navigator.storage.estimate()
  return { usage, quota }
}

// Лёгкая сводка для полки: сколько страниц и миниатюра обложки — без загрузки всех сканов.
export async function getBookSummary(bookId) {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const t = db.transaction('pages', 'readonly')
    const index = t.objectStore('pages').index('bookId')
    let count = 0
    let first = null
    const countReq = index.count(bookId)
    countReq.onsuccess = () => {
      count = countReq.result
    }
    const cursorReq = index.openCursor(bookId)
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result
      if (!cursor) return
      const page = cursor.value
      if (!first || page.order < first.order) first = page
      cursor.continue()
    }
    // обложка полки: миниатюра первой страницы, а если скан уже стал
    // картинкой на странице — берём её миниатюру
    t.oncomplete = () =>
      resolve({ count, cover: first?.thumb || first?.items?.[0]?.thumb || null })
    t.onerror = () => reject(t.error)
  })
}

/* ---------- служебные записи ---------- */

export async function getMeta(key) {
  const row = await tx('meta', 'readonly', (s) => reqValue(s.get(key)))
  return row?.value ?? null
}

export async function setMeta(key, value) {
  await tx('meta', 'readwrite', (s) => s.put({ key, value }))
  return value
}

export async function clearMeta(key) {
  await tx('meta', 'readwrite', (s) => s.delete(key))
}

// Новая расстановка: для каждой книжки её полка и место на ней.
export async function placeBooks(places) {
  const db = await openDB()
  await new Promise((resolve, reject) => {
    const t = db.transaction('books', 'readwrite')
    const store = t.objectStore('books')
    places.forEach(({ id, shelf, order }) => {
      const get = store.get(id)
      get.onsuccess = () => {
        const book = get.result
        if (book) store.put({ ...book, shelf, order })
      }
    })
    t.oncomplete = resolve
    t.onerror = () => reject(t.error)
  })
}

// Есть ли в скетчбуке хоть одно изображение: формат можно менять, пока их нет —
// иначе уже размещённые картинки поехали бы вместе с пропорциями страницы.
export async function bookHasImages(bookId) {
  const pages = await listPages(bookId)
  return pages.some((p) => p.blob || (p.items || []).some((i) => i.blob))
}
