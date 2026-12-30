import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { receiveCommands } from './t3-fixture.mjs'

function frame(value) {
  const body = Buffer.from(JSON.stringify(value))
  const bytes = body.length
  const header = Buffer.alloc(bytes < 126 ? 2 : bytes < 65536 ? 4 : 10)
  header[0] = 0x81
  if (header.length === 2) header[1] = 128 + bytes
  else if (header.length === 4) {
    header[1] = 254
    header.writeUInt16BE(bytes, 2)
  } else {
    header[1] = 255
    header.writeBigUInt64BE(BigInt(bytes), 2)
  }
  const mask = Buffer.from([18, 202, 44, 57])
  return Buffer.concat([header, mask, body.map((b, i) => b ^ mask[i % 4])])
}

test('the T3 fixture waits for complete commands across TCP reads and preserves coalesced frames', () => {
  const values = [{ text: 'one' }, { text: '中'.repeat(12000) }, { text: '🙂'.repeat(25000) }, { text: 'four' }]
  const [a, b, c, d] = values.map(frame)
  const socket = new EventEmitter()
  const calls = []
  receiveCommands(socket, (command) => calls.push(command), a.subarray(0, 1))
  socket.emit('data', Buffer.concat([a.subarray(1), b.subarray(0, 3)]))
  socket.emit('data', b.subarray(3, 32664))
  assert.deepEqual(calls, values.slice(0, 1))
  socket.emit('data', Buffer.concat([b.subarray(32664), c.subarray(0, 9)]))
  socket.emit('data', c.subarray(9, 65537))
  assert.deepEqual(calls, values.slice(0, 2))
  socket.emit('data', Buffer.concat([c.subarray(65537), d]))
  assert.deepEqual(calls, values)
})
