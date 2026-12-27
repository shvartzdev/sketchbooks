import { addPages, createBook, getBook, listPages, updateBook } from './db.js'
import { bookmarksFromManifest, bookmarksToManifest } from './sections.js'
import { makeThumb } from './images.js'
import { getCrop } from './crop.js'

/*
 * Обмен с обычной папкой на диске.
 *
 * Скетчбук раскладывается так:
 *   <папка>/<slug>/book.json      — описание: формат, страницы, рамки, кадры, повороты
 *   <папка>/<slug>/images/*.jpg   — сами картинки, по файлу на версию изображения
 *
 * Смысл в том, чтобы папку можно было положить в git: book.json — текст,
 * он нормально диффится, а неизменённые картинки не переписываются. Геометрия
 * живёт в book.json; пиксельная правка создаёт новую версию файла.
 */

export const FORMAT = 'sketchbook/1'
export const canUseFolders = () => typeof window.showDirectoryPicker === 'function'

export function imageAssetFilename(item) {
  return `${item.id}${item.assetVersion ? `-${item.assetVersion}` : ''}.jpg`
}

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
  э: 'e', ю: 'yu', я: 'ya',
}

export function slugify(title) {
  const latin = (title || '')
    .toLowerCase()
    .split('')
    .map((ch) => TRANSLIT[ch] ?? ch)
    .join('')
  const slug = latin.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return slug || 'sketchbook'
}

// Старые страницы держат скан подложкой — на экспорте показываем его обычной картинкой.
function itemsOf(page) {
  if (page.blob) {
    return [
      {
        id: page.id,
        blob: page.blob,
        thumb: page.thumb,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        rot: 0,
        crop: { x: 0, y: 0, w: 1, h: 1 },
        iw: page.w,
        ih: page.h,
      },
      ...(page.items || []),
    ]
  }
  return page.items || []
}

async function writeFile(dir, name, blob) {
  const handle = await dir.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  await writable.write(blob)
  await writable.close()
}

async function fileExists(dir, name) {
  try {
    await dir.getFileHandle(name)
    return true
  } catch {
    return false
  }
}

async function readJson(dir, name) {
  const handle = await dir.getFileHandle(name)
  const file = await handle.getFile()
  return JSON.parse(await file.text())
}

/* ---------- экспорт ---------- */

// Геометрия изображения живёт в book.json. Пиксельная правка получает новую
// версию файла, после чего старый исходник удаляется как больше не используемый.
export async function exportBook(bookId, dirHandle, onProgress) {
  const [book, pages] = await Promise.all([getBook(bookId), listPages(bookId)])
  // имя папки закрепляем за книжкой навсегда: переименование не должно
  // переносить всё в новую папку и городить в git переезд файлов
  const slug = book.slug || `${slugify(book.title)}-${book.id.slice(0, 4)}`
  if (!book.slug) await updateBook(bookId, { slug })
  const bookDir = await dirHandle.getDirectoryHandle(slug, { create: true })
  const imagesDir = await bookDir.getDirectoryHandle('images', { create: true })
  // Миниатюры лежат файлами рядом: на сайте их неоткуда взять на лету, а
  // листать сотню страниц полноразмерными снимками телефон не станет.
  const thumbsDir = await bookDir.getDirectoryHandle('thumbs', { create: true })

  const total = pages.reduce((n, p) => n + itemsOf(p).length, 0)
  let done = 0

  const manifest = {
    format: FORMAT,
    title: book.title,
    widthMm: book.widthMm,
    heightMm: book.heightMm,
    coverColor: book.coverColor,
    year: book.year ?? null,
    // снимок обложки лежит среди картинок; нет его — обложку рисуют из цвета
    cover: null,
    // место на стене едет вместе с книжкой: сайт расставляет полку так же,
    // как она стоит дома
    shelf: book.shelf ?? null,
    order: book.order ?? null,
    createdAt: book.createdAt,
    updatedAt: book.updatedAt,
    pages: [],
  }

  for (const page of pages) {
    const items = []
    for (const it of itemsOf(page)) {
      if (it.kind === 'map') {
        items.push({ ...it })
        continue
      }
      // Подпись — это текст, а не файл: она целиком живёт в book.json.
      if (it.kind === 'text') {
        items.push({
          id: it.id,
          kind: 'text',
          text: it.text ?? '',
          x: round(it.x),
          y: round(it.y),
          w: round(it.w),
          h: round(it.h),
          rot: round(it.rot || 0, 1),
          size: round(it.size ?? 0.05, 4),
          align: it.align || 'center',
          color: it.color || '#2a241c',
          font: it.font || 'serif',
          weight: it.weight || 400,
        })
        continue
      }
      const file = imageAssetFilename(it)
      if (it.blob && !(await fileExists(imagesDir, file))) {
        await writeFile(imagesDir, file, it.blob)
      }
      if (it.thumb && !(await fileExists(thumbsDir, file))) {
        await writeFile(thumbsDir, file, it.thumb)
      }
      const c = getCrop(it)
      items.push({
        id: it.id,
        file: `images/${file}`,
        thumb: it.thumb ? `thumbs/${file}` : null,
        ...(it.assetVersion ? { assetVersion: it.assetVersion } : {}),
        x: round(it.x),
        y: round(it.y),
        w: round(it.w),
        h: round(it.h),
        rot: round(it.rot || 0, 1),
        crop: { x: round(c.x), y: round(c.y), w: round(c.w), h: round(c.h) },
        iw: it.iw ?? null,
        ih: it.ih ?? null,
        ...(it.spreadDraft ? { spreadDraft: it.spreadDraft } : {}),
      })
      onProgress?.(++done, total)
    }
    manifest.pages.push({
      id: page.id,
      items,
      ...(page.locationName ? { locationName: page.locationName } : {}),
      ...(Number.isFinite(page.lat) ? { lat: round(page.lat, 6) } : {}),
      ...(Number.isFinite(page.lon) ? { lon: round(page.lon, 6) } : {}),
      ...(page.map ? { map: page.map } : {}),
      ...(page.localVideos?.length ? { localVideos: page.localVideos } : {}),
    })
  }

  // Имя файла обложки — от её id: новая обложка ложится новым файлом, и сборка
  // сайта не примет её за старую, у которой копии для экрана уже готовы.
  if (book.cover) {
    const file = `cover-${book.coverId}.jpg`
    if (!(await fileExists(imagesDir, file))) await writeFile(imagesDir, file, book.cover)
    manifest.cover = `images/${file}`
  }

  // Закладки держатся за страницу, а в файле страница — это её место в списке:
  // при переносе на другую машину у страниц будут новые id, а порядок тот же.
  manifest.bookmarks = bookmarksToManifest(book.bookmarks || [], pages)

  await writeFile(
    bookDir,
    'book.json',
    new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' }),
  )

  // подчищаем картинки удалённых страниц, чтобы репозиторий не пух
  const usedImages = new Set(
    manifest.pages.flatMap((p) => p.items
      .filter((i) => i.kind !== 'text' && i.kind !== 'map')
      .map((i) => i.file.split('/').pop())),
  )
  const usedThumbs = new Set(
    manifest.pages.flatMap((p) => p.items
      .filter((i) => i.kind !== 'text' && i.kind !== 'map' && i.thumb)
      .map((i) => i.thumb.split('/').pop())),
  )
  if (manifest.cover) usedImages.add(manifest.cover.split('/').pop())
  let removed = 0
  for (const [dir, used] of [[imagesDir, usedImages], [thumbsDir, usedThumbs]]) {
    for await (const entry of dir.values()) {
      if (entry.kind === 'file' && !used.has(entry.name)) {
        await dir.removeEntry(entry.name)
        removed++
      }
    }
  }

  return { slug, pages: pages.length, images: total, removed }
}

const round = (v, digits = 5) => Number((v ?? 0).toFixed(digits))

/* ---------- импорт ---------- */

// Принимаем и папку одного скетчбука, и папку, в которой их несколько.
async function findBookDirs(dirHandle) {
  const found = []
  try {
    await dirHandle.getFileHandle('book.json')
    return [dirHandle]
  } catch {
    // пойдём смотреть вложенные папки
  }
  for await (const entry of dirHandle.values()) {
    if (entry.kind !== 'directory') continue
    try {
      await entry.getFileHandle('book.json')
      found.push(entry)
    } catch {
      // не скетчбук — пропускаем
    }
  }
  return found
}

async function importOne(bookDir, onProgress) {
  const manifest = await readJson(bookDir, 'book.json')
  if (manifest.format !== FORMAT) {
    throw new Error(`Незнакомый формат: ${manifest.format || 'не указан'}`)
  }
  const imagesDir = await bookDir.getDirectoryHandle('images')
  const book = await createBook({
    title: manifest.title || bookDir.name,
    widthMm: manifest.widthMm,
    heightMm: manifest.heightMm,
    coverColor: manifest.coverColor,
    year: manifest.year ?? null,
  })

  const total = manifest.pages.reduce((n, p) => n + (p.items?.length || 0), 0)
  let done = 0
  const pages = []

  for (const page of manifest.pages) {
    const items = []
    for (const entry of page.items || []) {
      if (entry.kind === 'text' || entry.kind === 'map') {
        items.push({ ...entry })
        continue
      }
      const name = entry.file.split('/').pop()
      const blob = await (await imagesDir.getFileHandle(name)).getFile()
      const { thumb, w, h } = await makeThumb(blob)
      items.push({
        id: entry.id,
        blob,
        thumb,
        x: entry.x,
        y: entry.y,
        w: entry.w,
        h: entry.h,
        rot: entry.rot || 0,
        crop: entry.crop,
        iw: entry.iw ?? w,
        ih: entry.ih ?? h,
        ...(entry.assetVersion ? { assetVersion: entry.assetVersion } : {}),
        ...(entry.spreadDraft ? { spreadDraft: entry.spreadDraft } : {}),
      })
      onProgress?.(++done, total)
    }
    pages.push({
      items,
      locationName: page.locationName ?? '',
      lat: Number.isFinite(page.lat) ? page.lat : null,
      lon: Number.isFinite(page.lon) ? page.lon : null,
      ...(page.map ? { map: page.map } : {}),
      ...(page.localVideos?.length ? { localVideos: page.localVideos } : {}),
    })
  }

  const created = await addPages(book.id, pages)
  // место на полке приезжает вместе с книжкой: после git clone стена
  // собирается ровно такой, какой её оставили
  await updateBook(book.id, {
    bookmarks: bookmarksFromManifest(manifest.bookmarks || [], created),
    slug: bookDir.name,
    ...(await readCover(imagesDir, manifest.cover)),
    shelf: manifest.shelf ?? undefined,
    order: manifest.order ?? undefined,
  })
  return { id: book.id, title: book.title, pages: pages.length }
}

// Обложка из папки: сам снимок и миниатюра для фона ленты.
async function readCover(imagesDir, path) {
  if (!path) return {}
  const name = path.split('/').pop()
  try {
    const blob = await (await imagesDir.getFileHandle(name)).getFile()
    const { thumb } = await makeThumb(blob)
    return { cover: blob, coverThumb: thumb, coverId: name.replace(/^cover-|\.jpg$/g, '') }
  } catch {
    return {} // файла нет — обложка нарисуется из цвета
  }
}

export async function importBooks(dirHandle, onProgress) {
  const dirs = await findBookDirs(dirHandle)
  if (!dirs.length) throw new Error('В папке нет book.json — это не выгрузка скетчбука')
  const imported = []
  for (const dir of dirs) imported.push(await importOne(dir, onProgress))
  return imported
}

// Подхватить из папки то, чего нет в браузере: так после git clone на другой
// машине скетчбуки появляются на полке сами, без всяких кнопок «импорт».
export async function importMissing(dirHandle, knownSlugs, onProgress) {
  const dirs = await findBookDirs(dirHandle)
  const fresh = dirs.filter((d) => !knownSlugs.includes(d.name))
  const imported = []
  for (const dir of fresh) imported.push(await importOne(dir, onProgress))
  return imported
}
