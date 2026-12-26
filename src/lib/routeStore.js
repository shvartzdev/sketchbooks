import { askPermission, folderState, getFolder } from './folder.js'
import { getMeta, setMeta } from './db.js'
import { routesFromLegacy, validateRoutes } from './routes.js'

const META_KEY = 'routes'
const ROUTES_FILE = 'routes.json'
const BASE_URL = import.meta.env?.BASE_URL || '/'

async function readFile(handle) {
  const file = await handle.getFileHandle(ROUTES_FILE)
  return JSON.parse(await (await file.getFile()).text())
}

async function readPublicRoutes(baseUrl) {
  let response
  try {
    response = await fetch(`${baseUrl}data/${ROUTES_FILE}`)
  } catch (error) {
    throw new Error('Не удалось загрузить маршруты. Проверьте соединение и повторите попытку.', { cause: error })
  }
  if (response.status === 404 || response.headers?.get?.('content-type')?.includes('text/html')) {
    try {
      response = await fetch(`${baseUrl}route-stops.json`)
    } catch (error) {
      throw new Error('Не удалось загрузить старый маршрут. Проверьте соединение и повторите попытку.', { cause: error })
    }
    if (!response.ok) throw new Error(`Не удалось загрузить маршрут (${response.status}).`)
    return routesFromLegacy(await response.json())
  }
  if (!response.ok) throw new Error(`Не удалось загрузить маршруты (${response.status}).`)
  return validateRoutes(await response.json())
}

export async function loadRoutesData(baseUrl = BASE_URL, { editor = !import.meta.env?.PROD } = {}) {
  if (editor) {
    const folder = await getFolder()
    if (folder && (await folderState(folder)) === 'granted') {
      try {
        const routes = validateRoutes(await readFile(folder))
        await setMeta(META_KEY, routes)
        return routes
      } catch (error) {
        if (error.name !== 'NotFoundError') throw error
      }
    }
    const stored = await getMeta(META_KEY)
    if (stored) return validateRoutes(stored)
  }
  return readPublicRoutes(baseUrl)
}

export async function saveRoutesData(data, { requestPermission = false } = {}) {
  const routes = validateRoutes(data)
  let folder
  let permission
  try {
    folder = await getFolder()
    if (folder) {
      permission = await folderState(folder)
      if (permission !== 'granted' && requestPermission) permission = await askPermission(folder)
    }
  } catch (error) {
    await setMeta(META_KEY, routes)
    return { synced: false, reason: 'error', error: error instanceof Error ? error.message : String(error) }
  }
  await setMeta(META_KEY, routes)
  if (!folder) return { synced: false, reason: 'unlinked' }
  if (permission !== 'granted') return { synced: false, reason: 'permission' }
  try {
    const file = await folder.getFileHandle(ROUTES_FILE, { create: true })
    const writable = await file.createWritable()
    await writable.write(JSON.stringify(routes, null, 2))
    await writable.close()
    return { synced: true }
  } catch (error) {
    return { synced: false, reason: 'error', error: error instanceof Error ? error.message : String(error) }
  }
}
