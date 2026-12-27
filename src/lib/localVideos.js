export async function storeLocalVideo(root, slug, file, id) {
  const extension = file.name.match(/\.[a-z0-9]{1,8}$/i)?.[0] || ''
  const name = `${id}${extension}`
  const directory = await root.getDirectoryHandle(slug, { create: true })
  try {
    await directory.getFileHandle(name)
    throw new Error('Файл с таким именем уже существует; повторите попытку.')
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error
  }
  const handle = await directory.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  try {
    await writable.write(file)
    await writable.close()
  } catch (error) {
    try {
      await writable.abort()
    } catch (abortError) {
      throw new AggregateError([error, abortError], 'Ошибка записи видео и отмены записи.')
    }
    throw error
  }
  return { id, file: name, name: file.name }
}

export async function readLocalVideo(root, slug, name) {
  const directory = await root.getDirectoryHandle(slug)
  return (await directory.getFileHandle(name)).getFile()
}
