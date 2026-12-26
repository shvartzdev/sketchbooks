import test from 'node:test'
import assert from 'node:assert/strict'
import { blurRegionToPixels, strongBlurRadius } from './imageBlur.js'

test('blur selection maps normalized coordinates to the source image', () => {
  assert.deepEqual(blurRegionToPixels({ x: 0.25, y: 0.5, w: 0.25, h: 0.25 }, 400, 200), {
    x: 100, y: 100, w: 100, h: 50,
  })
})

test('blur selection clips to image edges while covering partial pixels', () => {
  assert.deepEqual(blurRegionToPixels({ x: 0.998, y: 0.99, w: 0.02, h: 0.02 }, 100, 100), {
    x: 99, y: 99, w: 1, h: 1,
  })
})

test('blur selection rejects empty and non-intersecting regions', () => {
  assert.throws(() => blurRegionToPixels({ x: 0, y: 0, w: 0, h: 0.2 }, 100, 100), /Выделите область/)
  assert.throws(() => blurRegionToPixels({ x: 1.1, y: 0, w: 0.2, h: 0.2 }, 100, 100), /за границами/)
})

test('blur strength scales with image resolution and remains strong on small scans', () => {
  assert.ok(strongBlurRadius(2400, 1600) > strongBlurRadius(600, 400))
  assert.ok(strongBlurRadius(600, 400) >= 12)
})
