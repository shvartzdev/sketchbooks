import { loadMapRoute, mapPageError, mapStopIndex } from './mapPages.js'
import { DEFAULT_ROUTE_ID, routeStopRadius } from './routes.js'

function project(lat, lon, zoom) {
  const size = 256 * 2 ** zoom
  const sin = Math.sin(Math.max(-85.051129, Math.min(85.051129, lat)) * Math.PI / 180)
  return {
    x: size * (lon + 180) / 360,
    y: size * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)),
  }
}

function loadTile(x, y, z) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Не удалось загрузить подложку карты для PDF.'))
    image.src = `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
  })
}

export async function drawMapPage(ctx, map, width, height, baseUrl) {
  const invalid = mapPageError(map)
  if (invalid) throw new Error(invalid)
  const z = Math.floor(map.zoom)
  const scale = 2 ** (map.zoom - z)
  const world = 256 * 2 ** z
  const center = project(map.center[0], map.center[1], z)
  const viewWidth = map.width
  const viewHeight = viewWidth * height / width
  const left = center.x - viewWidth / (2 * scale)
  const top = center.y - viewHeight / (2 * scale)
  const right = center.x + viewWidth / (2 * scale)
  const bottom = center.y + viewHeight / (2 * scale)
  const count = 2 ** z
  const jobs = []
  for (let y = Math.max(0, Math.floor(top / 256)); y <= Math.min(count - 1, Math.floor(bottom / 256)); y++) {
    for (let x = Math.floor(left / 256); x <= Math.floor(right / 256); x++) {
      const wrapped = ((x % count) + count) % count
      jobs.push(loadTile(wrapped, y, z).then((image) => ({ image, x, y })))
    }
  }
  const [tiles, stops] = await Promise.all([
    Promise.all(jobs),
    map.routeId ? loadMapRoute(map.routeId, baseUrl) : Promise.resolve([]),
  ])
  const stopIndex = mapStopIndex(map, stops)
  if (map.routeId && !stops[stopIndex]) throw new Error('Выбранная остановка маршрута не найдена.')
  ctx.save()
  ctx.scale(width / viewWidth, height / viewHeight)
  ctx.fillStyle = '#e7ece8'
  ctx.fillRect(0, 0, viewWidth, viewHeight)
  for (const tile of tiles) {
    ctx.drawImage(tile.image, (tile.x * 256 - left) * scale, (tile.y * 256 - top) * scale, 256 * scale, 256 * scale)
  }
  const point = (stop) => {
    const p = project(stop.lat, stop.lon, z)
    p.x += Math.round((center.x - p.x) / world) * world
    return { x: (p.x - left) * scale, y: (p.y - top) * scale }
  }
  if (stops.length) {
    ctx.beginPath()
    stops.forEach((stop, index) => {
      const p = point(stop)
      if (index) ctx.lineTo(p.x, p.y)
      else ctx.moveTo(p.x, p.y)
    })
    ctx.strokeStyle = '#e48a45'
    ctx.lineWidth = 3
    ctx.setLineDash([])
    ctx.stroke()
    stops.forEach((stop) => {
      const p = point(stop)
      ctx.beginPath()
      ctx.arc(p.x, p.y, routeStopRadius(stop), 0, Math.PI * 2)
      ctx.fillStyle = '#2f5141'
      ctx.fill()
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1
      ctx.stroke()
    })
    const train = point(stops[stopIndex])
    ctx.beginPath()
    ctx.arc(train.x, train.y, 18, 0, Math.PI * 2)
    ctx.fillStyle = '#2f5141'
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 10px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(map.routeId === DEFAULT_ROUTE_ID ? '002Э' : '●', train.x, train.y)
  }
  ctx.font = '10px sans-serif'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'bottom'
  ctx.fillStyle = 'rgba(255,255,255,0.8)'
  ctx.fillRect(viewWidth - 105, viewHeight - 14, 105, 14)
  ctx.fillStyle = '#333'
  ctx.fillText('© OpenStreetMap', viewWidth - 3, viewHeight - 2)
  ctx.restore()
}
