import { createServer, request } from 'node:http'
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const publicHost = 't3.infinitedebate.com'
const publicOrigin = 'https://' + publicHost

export function phone(email, backendPort = 4191) {
  if (!email) throw Error('Set PHONE_EMAIL to the address allowed through Cloudflare Access')
  const backend = '127.0.0.1:' + backendPort
  const server = createServer((req, res) => {
    const { origin } = req.headers
    const safe = req.method === 'GET' || req.method === 'HEAD'
    // cloudflared verifies the JWT signature. This only refuses requests that skipped Access.
    if (
      req.headers.host !== publicHost ||
      req.headers['cf-access-authenticated-user-email'] !== email ||
      !req.headers['cf-access-jwt-assertion']?.trim() ||
      (origin === undefined ? !safe : origin !== publicOrigin)
    )
      return res.writeHead(403, { 'cache-control': 'no-store' }).end()

    const headers = Object.fromEntries(
      Object.entries(req.headers).filter(([name]) => !/^(cf-.*|connection|upgrade|cookie)$/.test(name)),
    )
    headers.host = backend
    if (origin) headers.origin = 'http://' + backend
    // Access keeps its own token in a cookie, so only the app's session cookie passes.
    const cookie = req.headers.cookie?.split(/; */).filter((c) => /^relay_\d+=/.test(c)).join('; ')
    if (cookie) headers.cookie = cookie

    const upstream = request(
      { host: '127.0.0.1', port: backendPort, method: req.method, path: req.url, headers, agent: false },
      (reply) => {
        const out = { ...reply.headers }
        delete out.connection
        if (out['set-cookie'])
          out['set-cookie'] = out['set-cookie'].map((c) => (/;\s*secure\s*(;|$)/i.test(c) ? c : c + '; Secure'))
        res.writeHead(reply.statusCode, out)
        res.flushHeaders()
        reply.on('error', () => res.destroy())
        reply.pipe(res)
      },
    )
    upstream.on('error', () => {
      if (res.headersSent) res.destroy()
      else res.writeHead(502, { 'cache-control': 'no-store' }).end('t3nfold is not running')
    })
    res.on('close', () => upstream.destroy()) // a closed page stops its voice or chat stream
    req.pipe(upstream)
  })
  // Outlasts cloudflared's 90-second idle connections, so it never reuses one closed here.
  server.keepAliveTimeout = 120_000
  return server
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  phone(process.env.PHONE_EMAIL).listen(4192, '127.0.0.1', () =>
    console.log('t3nfold phone proxy · http://127.0.0.1:4192 → http://127.0.0.1:4191'),
  )
