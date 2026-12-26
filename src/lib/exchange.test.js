import test from 'node:test'
import assert from 'node:assert/strict'
import { imageAssetFilename } from './exchange.js'

test('blurred image revisions get distinct source filenames', () => {
  assert.equal(imageAssetFilename({ id: 'image-id' }), 'image-id.jpg')
  assert.equal(imageAssetFilename({ id: 'image-id', assetVersion: 'revision' }), 'image-id-revision.jpg')
})
