export function blurRegionToPixels(region, width, height) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error('Некорректный размер изображения.')
  }
  if (![region?.x, region?.y, region?.w, region?.h].every(Number.isFinite) ||
      region.w <= 0 || region.h <= 0) {
    throw new Error('Выделите область изображения для размытия.')
  }

  const left = Math.max(0, Math.min(width, Math.floor(region.x * width)))
  const top = Math.max(0, Math.min(height, Math.floor(region.y * height)))
  const right = Math.max(0, Math.min(width, Math.ceil((region.x + region.w) * width)))
  const bottom = Math.max(0, Math.min(height, Math.ceil((region.y + region.h) * height)))
  if (right <= left || bottom <= top) throw new Error('Выделенная область находится за границами изображения.')
  return { x: left, y: top, w: right - left, h: bottom - top }
}

export function strongBlurRadius(width, height) {
  if (!Number.isFinite(width) || width < 1 || !Number.isFinite(height) || height < 1) {
    throw new Error('Некорректный размер изображения.')
  }
  return Math.max(12, Math.min(56, Math.round(Math.min(width, height) * 0.035)))
}

export async function blurImageRegions(source, regions) {
  if (!Array.isArray(regions) || !regions.length) {
    throw new Error('Выделите хотя бы одну область для размытия.')
  }
  const bitmap = await createImageBitmap(source)
  const canvas = document.createElement('canvas')
  const blurredCanvas = document.createElement('canvas')
  try {
    const { width, height } = bitmap
    const areas = regions.map((region) => blurRegionToPixels(region, width, height))
    const radius = strongBlurRadius(width, height)
    canvas.width = width
    canvas.height = height
    blurredCanvas.width = width
    blurredCanvas.height = height
    const context = canvas.getContext('2d')
    const blurredContext = blurredCanvas.getContext('2d')
    if (!context || !blurredContext || !('filter' in blurredContext)) {
      throw new Error('Блюр исходного изображения не поддерживается этим браузером.')
    }

    context.drawImage(bitmap, 0, 0)
    blurredContext.filter = `blur(${radius}px)`
    blurredContext.drawImage(bitmap, 0, 0)
    for (const area of areas) {
      context.save()
      context.beginPath()
      context.rect(area.x, area.y, area.w, area.h)
      context.clip()
      context.drawImage(blurredCanvas, 0, 0)
      context.restore()
    }

    const result = await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob
        ? resolve(blob)
        : reject(new Error('Не удалось создать размытое изображение.')), 'image/jpeg', 0.92)
    })
    return result
  } finally {
    bitmap.close?.()
    canvas.width = 0
    canvas.height = 0
    blurredCanvas.width = 0
    blurredCanvas.height = 0
  }
}
