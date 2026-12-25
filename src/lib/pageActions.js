export function pageDeletionImpact(pages, bookmarks, ids) {
  const selected = new Set(ids)
  const removed = pages.filter((page) => selected.has(page.id))
  const mapGroups = new Set(removed.flatMap((page) => (page.items || [])
    .filter((item) => item.kind === 'map' && item.groupId)
    .map((item) => item.groupId)))
  const groups = new Map()
  pages.forEach((page, index) => {
    for (const item of page.items || []) {
      if (item.kind !== 'map' || !item.groupId) continue
      const positions = groups.get(item.groupId) || []
      positions.push(index)
      groups.set(item.groupId, positions)
    }
  })
  const nextIndex = new Map()
  pages.filter((page) => !selected.has(page.id)).forEach((page, index) => nextIndex.set(page.id, index))
  const splitMap = [...groups.values()].some((positions) => {
    if (positions.length !== 2) return false
    const [left, right] = positions
    const nextLeft = nextIndex.get(pages[left].id)
    const nextRight = nextIndex.get(pages[right].id)
    return nextLeft !== undefined && nextRight !== undefined &&
      Math.floor((left + 1) / 2) === Math.floor((right + 1) / 2) &&
      Math.floor((nextLeft + 1) / 2) !== Math.floor((nextRight + 1) / 2)
  })
  return {
    hasMap: removed.some((page) => page.map || (page.items || []).some((item) => item.kind === 'map')),
    partialMap: pages.some((page) => !selected.has(page.id) &&
      (page.items || []).some((item) => item.kind === 'map' && mapGroups.has(item.groupId))),
    affectsBookmarks: bookmarks.some((bookmark) => selected.has(bookmark.pageId) || selected.has(bookmark.endPageId)),
    shiftsSpreads: removed.length % 2 !== 0,
    splitMap,
  }
}
