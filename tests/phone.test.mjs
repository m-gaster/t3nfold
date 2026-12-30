import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import test from 'node:test'
import { phone } from '../scripts/phone.mjs'

const email = 'owner@example.com'
const origin = 'https://t3.infinitedebate.com'
const access = {
  host: 't3.infinitedebate.com',
  'cf-access-authenticated-user-email': email,
  'cf-access-jwt-assertion': 'signed-token',
}

async function listen(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  return server.address().port
}

async function setup(t) {
  const seen = []
  const backend = await listen(t, createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    seen.push({ method: req.method, url: req.url, headers: req.headers, body })
    res.setHeader('set-cookie', ['relay_4191=abc; HttpOnly; SameSite=Strict; Path=/api', 'other=1; Secure'])
    res.writeHead(201, { 'content-type': 'text/plain' }).end('hello')
  }))
  return { seen, backend, port: await listen(t, phone(email, backend)) }
}

async function send(port, { method = 'GET', path = '/', headers = {}, body: payload } = {}) {
  const merged = Object.fromEntries(Object.entries({ ...access, ...headers }).filter(([, v]) => v !== undefined))
  const req = request({ host: '127.0.0.1', port, method, path, headers: merged, agent: false })
  req.end(payload)
  const [res] = await once(req, 'response')
  let body = ''
  for await (const chunk of res) body += chunk
  return { status: res.statusCode, headers: res.headers, body }
}

test('refuses requests without the exact host, identity, token or origin', async (t) => {
  const { seen, port } = await setup(t)
  const refused = [
    { headers: { host: '127.0.0.1:4192' } },
    { headers: { host: 't3.infinitedebate.com:443' } },
    { headers: { 'cf-access-authenticated-user-email': undefined } },
    { headers: { 'cf-access-authenticated-user-email': 'other@example.com' } },
    { headers: { 'cf-access-authenticated-user-email': [email, email] } },
    { headers: { 'cf-access-jwt-assertion': undefined } },
    { headers: { 'cf-access-jwt-assertion': '' } },
    { headers: { origin: 'https://example.org' } },
    { headers: { origin: 'http://t3.infinitedebate.com' } },
    { headers: { origin: 'null' } },
    { headers: { origin: '' } },
    ...['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].map((method) => ({ method })),
    { method: 'POST', headers: { origin: 'https://example.org' } },
  ]
  for (const options of refused) assert.equal((await send(port, options)).status, 403, JSON.stringify(options))
  assert.equal(seen.length, 0)
})

test('forwards an allowed action without Cloudflare credentials and secures the app cookie', async (t) => {
  const { seen, backend, port } = await setup(t)
  const reply = await send(port, {
    method: 'POST',
    path: '/api/act?x=1',
    body: '{"a":1}',
    headers: {
      origin,
      'content-type': 'application/json',
      'sec-fetch-site': 'same-origin',
      'cf-connecting-ip': '192.0.2.1',
      'cf-access-client-secret': 'service-secret',
      cookie: 'CF_Authorization=signed-token; relay_4191=abc; CF_AppSession=xyz',
    },
  })
  assert.equal(reply.status, 201)
  assert.equal(reply.body, 'hello')
  assert.deepEqual(reply.headers['set-cookie'], [
    'relay_4191=abc; HttpOnly; SameSite=Strict; Path=/api; Secure',
    'other=1; Secure',
  ])
  const [{ method, url, headers, body }] = seen
  assert.deepEqual([method, url, body], ['POST', '/api/act?x=1', '{"a":1}'])
  assert.equal(headers.host, '127.0.0.1:' + backend)
  assert.equal(headers.origin, 'http://127.0.0.1:' + backend)
  assert.equal(headers.cookie, 'relay_4191=abc')
  assert.equal(headers['content-type'], 'application/json')
  assert.equal(headers['sec-fetch-site'], 'same-origin')
  assert.deepEqual(Object.keys(headers).filter((name) => name.startsWith('cf-')), [])
  assert.doesNotMatch(JSON.stringify(headers), /signed-token|service-secret|xyz/)
})
