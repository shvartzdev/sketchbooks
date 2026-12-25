import test from 'node:test'
import assert from 'node:assert/strict'
import { pageDeletionImpact } from './pageActions.js'

test('deleting one half of a map warns about the remaining half and shifted spreads', () => {
  const pages = [
    { id: 'a', items: [{ kind: 'map', groupId: 'map' }] },
    { id: 'b', items: [{ kind: 'map', groupId: 'map' }] },
  ]
  assert.deepEqual(pageDeletionImpact(pages, [{ pageId: 'a', endPageId: 'b' }], ['a']), {
    hasMap: true, partialMap: true, affectsBookmarks: true, shiftsSpreads: true, splitMap: false,
  })
  assert.deepEqual(pageDeletionImpact(pages, [], ['a', 'b']), {
    hasMap: true, partialMap: false, affectsBookmarks: false, shiftsSpreads: false, splitMap: false,
  })
})

test('a legacy map is reported without treating an unrelated map as its other half', () => {
  const pages = [{ id: 'a', map: { center: [0, 0] } }, { id: 'b', items: [{ kind: 'map', groupId: 'other' }] }]
  assert.deepEqual(pageDeletionImpact(pages, [], ['a']), {
    hasMap: true, partialMap: false, affectsBookmarks: false, shiftsSpreads: true, splitMap: false,
  })
})

test('deleting an earlier page warns when an untouched map is split across spreads', () => {
  const pages = [
    { id: 'before' },
    { id: 'left', items: [{ kind: 'map', groupId: 'map' }] },
    { id: 'right', items: [{ kind: 'map', groupId: 'map' }] },
  ]
  const impact = pageDeletionImpact(pages, [], ['before'])
  assert.equal(impact.hasMap, false)
  assert.equal(impact.splitMap, true)
})
