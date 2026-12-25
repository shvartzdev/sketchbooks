import { deepStrictEqual, strictEqual } from 'node:assert'
import { test } from 'node:test'
import { bookmarksFromManifest, bookmarksToManifest, hiddenPageIndexes, sectionsFor, visibleSlots } from './sections.js'

const pages = Array.from({ length: 7 }, (_, index) => ({ id: String(index) }))
const bookmarks = [
  { id: 'later', pageId: '4', hidden: false },
  { id: 'earlier', pageId: '1', hidden: true },
]

test('sections use page order and hide up to the next bookmark', () => {
  const sections = sectionsFor(bookmarks, pages)
  deepStrictEqual(sections.map(({ start, end }) => [start, end]), [[1, 3], [4, 6]])
  deepStrictEqual([...hiddenPageIndexes(sections)], [1, 2, 3])
})

test('explicit ranges keep neighboring boundaries unchanged', () => {
  const sections = sectionsFor([
    { id: 'first', pageId: '0', endPageId: '2' },
    { id: 'moved', pageId: '4', endPageId: '4', hidden: true },
    { id: 'last', pageId: '5', endPageId: '6' },
  ], pages)
  deepStrictEqual(sections.map(({ start, end }) => [start, end]), [[0, 2], [4, 4], [5, 6]])
  deepStrictEqual([...hiddenPageIndexes(sections)], [4])
})

test('missing and duplicate bookmark positions do not hide other sections', () => {
  const sections = sectionsFor([
    { id: 'missing', pageId: 'missing', hidden: true },
    { id: 'empty', pageId: '1', hidden: true },
    { id: 'active', pageId: '1', hidden: false },
  ], pages)
  deepStrictEqual(sections.map(({ start, end }) => [start, end]), [[1, 0], [1, 6]])
  strictEqual(hiddenPageIndexes(sections).size, 0)
})

test('hidden pages leave the other side of a spread in place', () => {
  const slots = visibleSlots(pages, new Set([1, 2, 3]))
  deepStrictEqual(slots.map((slot) => slot.kind), [
    'cover', 'endpaper', 'page', 'blank', 'page', 'page', 'page', 'backcover',
  ])
  deepStrictEqual(slots.filter((slot) => slot.kind === 'page').map((slot) => slot.index), [0, 4, 5, 6])
})

test('all pages can be hidden without exposing their content', () => {
  const slots = visibleSlots(pages, new Set(pages.map((_, index) => index)))
  deepStrictEqual(slots.map((slot) => slot.kind), ['cover', 'backcover'])
})

test('hidden state survives export and import with new page IDs', () => {
  const manifest = bookmarksToManifest(bookmarks, pages)
  const importedPages = pages.map((page) => ({ id: `new-${page.id}` }))
  const imported = bookmarksFromManifest(manifest, importedPages)
  deepStrictEqual(imported.map(({ pageId, endPageId, hidden }) => [pageId, endPageId, !!hidden]), [
    ['new-4', 'new-6', false], ['new-1', 'new-3', true],
  ])
})

test('manifest preserves gaps between explicit section ranges', () => {
  const explicit = [
    { id: 'first', pageId: '0', endPageId: '2' },
    { id: 'second', pageId: '4', endPageId: '6' },
  ]
  const manifest = bookmarksToManifest(explicit, pages)
  const importedPages = pages.map((page) => ({ id: `new-${page.id}` }))
  const imported = bookmarksFromManifest(manifest, importedPages)
  deepStrictEqual(
    sectionsFor(imported, importedPages).map(({ start, end }) => [start, end]),
    [[0, 2], [4, 6]],
  )
})

test('legacy manifests derive section ends from the next bookmark', () => {
  const imported = bookmarksFromManifest([
    { id: 'first', title: 'First', page: 1 },
    { id: 'second', title: 'Second', page: 4 },
  ], pages)
  deepStrictEqual(
    sectionsFor(imported, pages).map(({ start, end }) => [start, end]),
    [[1, 3], [4, 6]],
  )
})

test('without hidden sections the original spreads remain unchanged', () => {
  const slots = visibleSlots(pages.slice(0, 3), new Set())
  deepStrictEqual(slots.map((slot) => slot.kind), [
    'cover', 'endpaper', 'page', 'page', 'page', 'blank', 'endpaper', 'backcover',
  ])
})

test('section location survives export and import', () => {
  const located = [{
    id: 'located',
    title: 'Байкал',
    color: '#86b59c',
    pageId: pages[1].id,
    endPageId: pages[2].id,
    locationName: 'Иркутск-Пасс.',
    lat: 52.283,
    lon: 104.261,
  }]
  const manifest = bookmarksToManifest(located, pages)
  const imported = bookmarksFromManifest(manifest, pages.map((page) => ({ id: `new-${page.id}` })))

  strictEqual(imported[0].locationName, 'Иркутск-Пасс.')
  strictEqual(imported[0].lat, 52.283)
  strictEqual(imported[0].lon, 104.261)
})
