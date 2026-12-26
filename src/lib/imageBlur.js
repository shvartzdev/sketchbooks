export const CLEANUP_CELL_SIZE = 8

function validatePixels(source, mask, width, height, pixelSize) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error('Некорректный размер изображения.')
  }
  if (source.length !== width * height * 4 || mask.length !== width * height) {
    throw new Error('Некорректные данные пикселей.')
  }
  if (!Number.isInteger(pixelSize) || pixelSize < 1) {
    throw new Error('Некорректный размер ячейки обработки.')
  }
}

function averageColor(samples) {
  const color = [0, 0, 0]
  for (const sample of samples) {
    color[0] += sample.red
    color[1] += sample.green
    color[2] += sample.blue
  }
  return color.map((channel) => Math.round(channel / samples.length))
}

function sampleBackground(source, mask, width, height, centerX, centerY, cellSize, radius) {
  const samples = []
  const step = cellSize * 2
  const distances = [...new Set(
    [step, step * 2, step * 4, step * 6, radius]
      .filter((distance) => distance <= radius),
  )].sort((a, b) => a - b)
  const sampled = new Set()

  const addSample = (x, y) => {
    x = Math.round(x)
    y = Math.round(y)
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const pixel = y * width + x
    if (sampled.has(pixel) || mask[pixel]) return
    sampled.add(pixel)
    const index = pixel * 4
    const red = source[index]
    const green = source[index + 1]
    const blue = source[index + 2]
    samples.push({
      red,
      green,
      blue,
      lightness: red * 0.2126 + green * 0.7152 + blue * 0.0722,
    })
  }

  const addRing = (distance) => {
    for (let offset = -distance; offset <= distance; offset += step) {
      addSample(centerX + offset, centerY - distance)
      addSample(centerX + offset, centerY + distance)
      addSample(centerX - distance, centerY + offset)
      addSample(centerX + distance, centerY + offset)
    }
  }

  for (const distance of distances) {
    addRing(distance)
    if (samples.length >= 8) break
  }
  let distance = distances.at(-1) || step
  const maxDistance = Math.max(width, height)
  while (samples.length < 8 && distance < maxDistance) {
    distance = Math.min(maxDistance, Math.max(distance + step, distance * 2))
    addRing(distance)
  }

  if (!samples.length) return null
  samples.sort((a, b) => b.lightness - a.lightness)
  return averageColor(samples.slice(0, Math.max(1, Math.ceil(samples.length / 2))))
}

function estimateGlobalBackground(source, mask, width, height, cellSize) {
  const step = Math.max(cellSize, Math.ceil(Math.sqrt(width * height / 20000)))
  let samples = []
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const pixel = y * width + x
      if (mask[pixel]) continue
      const index = pixel * 4
      const red = source[index]
      const green = source[index + 1]
      const blue = source[index + 2]
      samples.push({
        red,
        green,
        blue,
        lightness: red * 0.2126 + green * 0.7152 + blue * 0.0722,
      })
    }
  }
  if (!samples.length) {
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const index = (y * width + x) * 4
        const red = source[index]
        const green = source[index + 1]
        const blue = source[index + 2]
        samples.push({
          red,
          green,
          blue,
          lightness: red * 0.2126 + green * 0.7152 + blue * 0.0722,
        })
      }
    }
  }
  samples.sort((a, b) => b.lightness - a.lightness)
  return averageColor(samples.slice(0, Math.max(1, Math.ceil(samples.length / 3))))
}

export function cleanBrushMask(source, mask, width, height, cellSize = CLEANUP_CELL_SIZE, sampleRadius = cellSize * 6) {
  validatePixels(source, mask, width, height, cellSize)
  if (!Number.isFinite(sampleRadius) || sampleRadius < cellSize) {
    throw new Error('Некорректная область подбора цвета фона.')
  }

  const output = new Uint8ClampedArray(source)
  let fallbackColor = null
  for (let top = 0; top < height; top += cellSize) {
    const bottom = Math.min(height, top + cellSize)
    for (let left = 0; left < width; left += cellSize) {
      const right = Math.min(width, left + cellSize)
      let covered = false
      for (let y = top; y < bottom && !covered; y++) {
        for (let x = left; x < right; x++) {
          if (mask[y * width + x]) {
            covered = true
            break
          }
        }
      }
      if (!covered) continue

      const backgroundColor = sampleBackground(
        source, mask, width, height,
        (left + right - 1) / 2, (top + bottom - 1) / 2,
        cellSize, sampleRadius,
      )
      if (!backgroundColor) {
        fallbackColor ||= estimateGlobalBackground(source, mask, width, height, cellSize)
      }
      const fillColor = backgroundColor || fallbackColor

      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          if (!mask[y * width + x]) continue
          const index = (y * width + x) * 4
          output[index] = fillColor[0]
          output[index + 1] = fillColor[1]
          output[index + 2] = fillColor[2]
        }
      }
    }
  }
  return output
}

export async function cleanBrushStrokes(source, strokes) {
  if (!Array.isArray(strokes) || !strokes.length) {
    throw new Error('Проведи кистью по тексту, который нужно скрыть.')
  }
  const bitmap = await createImageBitmap(source)
  const canvas = document.createElement('canvas')
  const maskCanvas = document.createElement('canvas')
  try {
    const { width, height } = bitmap
    canvas.width = width
    canvas.height = height
    maskCanvas.width = width
    maskCanvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    const maskContext = maskCanvas.getContext('2d', { willReadFrequently: true })
    if (!context || !maskContext) throw new Error('Обработка изображения не поддерживается этим браузером.')

    context.drawImage(bitmap, 0, 0)
    const mask = new Uint8Array(width * height)
    maskContext.fillStyle = '#fff'
    maskContext.strokeStyle = '#fff'
    maskContext.lineCap = 'round'
    maskContext.lineJoin = 'round'
    let maxBrushWidth = 0
    for (const stroke of strokes) {
      if (!Array.isArray(stroke?.points) || !stroke.points.length ||
          !Number.isFinite(stroke.width) || stroke.width <= 0 ||
          stroke.points.some((point) =>
            !Number.isFinite(point?.x) || !Number.isFinite(point?.y))) {
        throw new Error('Некорректная линия кисти.')
      }
      maxBrushWidth = Math.max(maxBrushWidth, stroke.width)
      maskContext.lineWidth = stroke.width
      maskContext.beginPath()
      if (stroke.points.length === 1) {
        const point = stroke.points[0]
        maskContext.arc(point.x, point.y, stroke.width / 2, 0, Math.PI * 2)
        maskContext.fill()
      } else {
        maskContext.moveTo(stroke.points[0].x, stroke.points[0].y)
        for (const point of stroke.points.slice(1)) maskContext.lineTo(point.x, point.y)
        maskContext.stroke()
      }
    }
    const maskPixels = maskContext.getImageData(0, 0, width, height).data
    for (let pixel = 0; pixel < mask.length; pixel++) mask[pixel] = maskPixels[pixel * 4 + 3]

    const sourcePixels = context.getImageData(0, 0, width, height)
    const sampleRadius = Math.max(CLEANUP_CELL_SIZE * 6, maxBrushWidth / 2 + CLEANUP_CELL_SIZE * 2)
    sourcePixels.data.set(cleanBrushMask(
      sourcePixels.data, mask, width, height, CLEANUP_CELL_SIZE, sampleRadius,
    ))
    context.putImageData(sourcePixels, 0, 0)

    const result = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob
        ? resolve(blob)
        : reject(new Error('Не удалось создать обработанное изображение.')), 'image/jpeg', 0.92)
    })
    return result
  } finally {
    bitmap.close?.()
    canvas.width = 0
    canvas.height = 0
    maskCanvas.width = 0
    maskCanvas.height = 0
  }
}
