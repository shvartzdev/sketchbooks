import test from 'node:test'
import assert from 'node:assert/strict'
import { CLEANUP_CELL_SIZE, cleanBrushMask } from './imageBlur.js'

test('brush cleanup replaces marked text with a nearby background shade', () => {
  const width = 32
  const height = 32
  const source = new Uint8ClampedArray(width * height * 4)
  const mask = new Uint8Array(width * height)
  for (let pixel = 0; pixel < width * height; pixel++) {
    source.set([224, 216, 204, 255], pixel * 4)
  }

  for (let y = 8; y < 16; y++) {
    for (let x = 8; x < 16; x++) {
      const pixel = y * width + x
      mask[pixel] = 255
      source.set([35, 30, 25, 255], pixel * 4)
    }
  }
  mask[14 * width + 14] = 0
  source.set([18, 90, 170, 255], (14 * width + 14) * 4)

  const output = cleanBrushMask(source, mask, width, height, CLEANUP_CELL_SIZE, 16)
  const replaced = [...output.slice((10 * width + 10) * 4, (10 * width + 10) * 4 + 4)]
  assert.deepEqual(replaced, [224, 216, 204, 255])
  assert.deepEqual([...output.slice((10 * width + 20) * 4, (10 * width + 20) * 4 + 4)], [224, 216, 204, 255])
  assert.deepEqual([...output.slice((14 * width + 14) * 4, (14 * width + 14) * 4 + 4)], [18, 90, 170, 255])
  assert.deepEqual([...output.slice((20 * width + 20) * 4, (20 * width + 20) * 4 + 4)], [224, 216, 204, 255])
})

test('brush cleanup does not add artificial pixel variation', () => {
  const width = 48
  const height = 24
  const source = new Uint8ClampedArray(width * height * 4)
  const mask = new Uint8Array(width * height)
  for (let pixel = 0; pixel < width * height; pixel++) {
    source.set([244, 240, 230, 255], pixel * 4)
  }
  for (let y = 8; y < 16; y++) {
    for (let x = 8; x < 40; x++) {
      mask[y * width + x] = 255
      source.set([24, 22, 20, 255], (y * width + x) * 4)
    }
  }

  const output = cleanBrushMask(source, mask, width, height, 8, 16)
  const shades = [10, 18, 26, 34].map((x) => [...output.slice((10 * width + x) * 4, (10 * width + x) * 4 + 3)].join(','))
  assert.equal(new Set(shades).size, 1)
})

test('brush cleanup leaves pixels outside the brush mask unchanged', () => {
  const width = 24
  const height = 24
  const source = new Uint8ClampedArray(width * height * 4)
  const mask = new Uint8Array(width * height)
  for (let pixel = 0; pixel < width * height; pixel++) {
    source.set([210, 205, 198, 255], pixel * 4)
  }
  for (let y = 8; y < 16; y++) {
    for (let x = 8; x < 16; x++) {
      mask[y * width + x] = 255
      source.set([20, 20, 20, 255], (y * width + x) * 4)
    }
  }

  const output = cleanBrushMask(source, mask, width, height, 8, 8)
  assert.deepEqual([...output.slice((1 * width + 1) * 4, (1 * width + 1) * 4 + 4)], [210, 205, 198, 255])
  assert.deepEqual([...output.slice((17 * width + 17) * 4, (17 * width + 17) * 4 + 4)], [210, 205, 198, 255])
})

test('brush cleanup finds background beyond a large painted area', () => {
  const width = 64
  const height = 64
  const source = new Uint8ClampedArray(width * height * 4)
  const mask = new Uint8Array(width * height)
  for (let pixel = 0; pixel < width * height; pixel++) {
    source.set([226, 218, 204, 255], pixel * 4)
  }
  for (let y = 8; y < 56; y++) {
    for (let x = 8; x < 56; x++) {
      mask[y * width + x] = 255
      source.set([25, 22, 20, 255], (y * width + x) * 4)
    }
  }

  const output = cleanBrushMask(source, mask, width, height, 8, 16)
  const shade = [...output.slice((32 * width + 32) * 4, (32 * width + 32) * 4 + 3)]
  assert.deepEqual(shade, [226, 218, 204])
})

test('brush cleanup uses a fallback background estimate when the whole image is brushed', () => {
  const width = 24
  const height = 24
  const source = new Uint8ClampedArray(width * height * 4)
  const mask = new Uint8Array(width * height).fill(255)
  for (let pixel = 0; pixel < width * height; pixel++) {
    source.set([230, 222, 208, 255], pixel * 4)
  }
  source.set([20, 18, 16, 255], (12 * width + 12) * 4)

  const output = cleanBrushMask(source, mask, width, height, 8, 16)
  assert.ok(output[(12 * width + 12) * 4] > 20)
})

test('brush cleanup validates dimensions, mask data, and sample radius', () => {
  assert.throws(() => cleanBrushMask(new Uint8ClampedArray(4), new Uint8Array(1), 0, 1), /размер изображения/)
  assert.throws(() => cleanBrushMask(new Uint8ClampedArray(4), new Uint8Array(0), 1, 1), /данные пикселей/)
  assert.throws(() => cleanBrushMask(new Uint8ClampedArray(4), new Uint8Array(1), 1, 1, 8, 2), /область подбора/)
})
