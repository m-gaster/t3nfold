import { connect } from 'node:net'
import { readFileSync } from 'node:fs'

const [socket, payload] = process.argv.slice(2)
const request = JSON.parse(payload || readFileSync(0, 'utf8'))
const client = connect(socket, () => client.write(JSON.stringify(request) + '\n'))
let raw = ''
client.setEncoding('utf8').on('data', (data) => (raw += data))
client.on('error', (err) => {
  console.error('Supervisor unavailable:', err.message)
  process.exitCode = 1
})
client.on('end', () => {
  const reply = JSON.parse(raw)
  if (reply.error) {
    console.error(reply.error)
    process.exitCode = 1
  } else console.log(JSON.stringify(reply.result, null, 2))
})
