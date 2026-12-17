import { strictEqual } from 'node:assert'
import { test } from 'node:test'
import { limitGesturePosition } from './flip.js'

test('one gesture cannot move more than two spreads in either direction', () => {
  strictEqual(limitGesturePosition(100, 10), 12)
  strictEqual(limitGesturePosition(-100, 10), 8)
  strictEqual(limitGesturePosition(11.5, 10), 11.5)
  strictEqual(limitGesturePosition(8.5, 10), 8.5)
})

test('the same limit applies at the start and end of a book', () => {
  strictEqual(limitGesturePosition(50, 0), 2)
  strictEqual(limitGesturePosition(-50, 20), 18)
})
