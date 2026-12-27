import test from 'node:test'
import assert from 'node:assert/strict'
import { readLocalVideo, storeLocalVideo } from './localVideos.js'

function directory() {
  const directories = new Map()
  const files = new Map()
  const missing = () => Object.assign(new Error('not found'), { name: 'NotFoundError' })
  return {
    async getDirectoryHandle(name, options) {
      if (!directories.has(name)) {
        if (!options?.create) throw missing()
        directories.set(name, directory())
      }
      return directories.get(name)
    },
    async getFileHandle(name, options) {
      if (!files.has(name)) {
        if (!options?.create) throw missing()
        let value
        files.set(name, {
          async createWritable() {
            return {
              async write(file) { value = file },
              async close() {},
              async abort() {},
            }
          },
          async getFile() { return value },
        })
      }
      return files.get(name)
    },
  }
}

test('stores a video in its book folder and reads the original bytes', async () => {
  const root = directory()
  const file = new Blob(['video bytes'], { type: 'video/mp4' })
  file.name = 'мой фильм.mp4'
  const video = await storeLocalVideo(root, 'book-one', file, 'video-1')
  assert.deepEqual(video, { id: 'video-1', file: 'video-1.mp4', name: 'мой фильм.mp4' })
  assert.equal(await (await readLocalVideo(root, 'book-one', video.file)).text(), 'video bytes')
  await assert.rejects(readLocalVideo(root, 'other-book', video.file), { name: 'NotFoundError' })
})

test('does not overwrite an existing local video', async () => {
  const root = directory()
  const original = Object.assign(new Blob(['original']), { name: 'first.mp4' })
  const replacement = Object.assign(new Blob(['replacement']), { name: 'second.mp4' })
  await storeLocalVideo(root, 'book-one', original, 'same-id')
  await assert.rejects(storeLocalVideo(root, 'book-one', replacement, 'same-id'), /уже существует/)
  assert.equal(await (await readLocalVideo(root, 'book-one', 'same-id.mp4')).text(), 'original')
})
