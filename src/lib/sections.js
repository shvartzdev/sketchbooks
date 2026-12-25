export function sectionsFor(bookmarks, pages) {
  const pageIndex = new Map(pages.map((page, index) => [page.id, index]))
  const sorted = bookmarks
    .filter((bookmark) => pageIndex.has(bookmark.pageId))
    .map((bookmark) => ({ ...bookmark, start: pageIndex.get(bookmark.pageId) }))
    .sort((a, b) => a.start - b.start)
  return sorted.map((bookmark, index) => ({
    ...bookmark,
    end:
      pageIndex.get(bookmark.endPageId) ??
      (sorted[index + 1]?.start ?? pages.length) - 1,
  }))
}

export function hiddenPageIndexes(sections) {
  const hidden = new Set()
  for (const section of sections) {
    if (!section.hidden) continue
    for (let index = section.start; index <= section.end; index++) hidden.add(index)
  }
  return hidden
}

export function bookmarksToManifest(bookmarks, pages) {
  const pageIndex = new Map(pages.map((page, index) => [page.id, index]))
  const sections = new Map(sectionsFor(bookmarks, pages).map((section) => [section.id, section]))
  return bookmarks
    .filter((bookmark) => pageIndex.has(bookmark.pageId))
    .map((bookmark) => {
      const section = sections.get(bookmark.id)
      return {
        id: bookmark.id,
        title: bookmark.title,
        color: bookmark.color,
        page: pageIndex.get(bookmark.pageId),
        ...(section && section.end >= section.start ? { endPage: section.end } : {}),
        ...(bookmark.hidden ? { hidden: true } : {}),
        ...(bookmark.locationName ? { locationName: bookmark.locationName } : {}),
        ...(Number.isFinite(bookmark.lat) ? { lat: bookmark.lat } : {}),
        ...(Number.isFinite(bookmark.lon) ? { lon: bookmark.lon } : {}),
      }
    })
}

export function bookmarksFromManifest(bookmarks, pages) {
  return bookmarks
    .filter((bookmark) => pages[bookmark.page])
    .map((bookmark) => {
      const endPage = pages[bookmark.endPage]
      return {
        id: bookmark.id,
        title: bookmark.title,
        color: bookmark.color,
        pageId: pages[bookmark.page].id,
        ...(endPage ? { endPageId: endPage.id } : {}),
        ...(bookmark.hidden ? { hidden: true } : {}),
        ...(bookmark.locationName ? { locationName: bookmark.locationName } : {}),
        ...(Number.isFinite(bookmark.lat) ? { lat: bookmark.lat } : {}),
        ...(Number.isFinite(bookmark.lon) ? { lon: bookmark.lon } : {}),
      }
    })
}

export function visibleSlots(pages, hidden) {
  const inner = pages.map((page, index) =>
    hidden.has(index) ? { kind: 'blank' } : { kind: 'page', page, number: index + 1, index },
  )
  if (inner.length % 2 === 1) inner.push({ kind: 'blank' })
  const sides = [{ kind: 'endpaper' }, ...inner, { kind: 'endpaper' }]
  const slots = [{ kind: 'cover' }]
  for (let index = 0; index < sides.length; index += 2) {
    const spread = sides.slice(index, index + 2)
    if (!hidden.size || spread.some((side) => side.kind === 'page')) slots.push(...spread)
  }
  slots.push({ kind: 'backcover' })
  return slots
}
