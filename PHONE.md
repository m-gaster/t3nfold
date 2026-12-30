# Phone access through Cloudflare

`scripts/phone.mjs` lets a Cloudflare Tunnel reach a t3nfold already running on `127.0.0.1:4191`. It listens on `127.0.0.1:4192` and serves only `https://t3.infinitedebate.com`.

```sh
PHONE_EMAIL=you@example.com node scripts/phone.mjs
```

`PHONE_EMAIL` must match the address Cloudflare Access sends exactly, including case. Point the tunnel at the proxy, never at port 4191:

```yaml
ingress:
  - hostname: t3.infinitedebate.com
    service: http://127.0.0.1:4192
    originRequest:
      access:
        required: true
        teamName: <team name>
        audTag: [<Access application audience tag>]
  - service: http_status:404
```

Do not set `httpHostHeader`; the proxy needs the public host. The Access policy should allow only the same address.

- **cloudflared checks the token.** It verifies the Access JWT's signature and audience. The proxy checks only that a token is present, so keep `access.required` on.
- **The proxy refuses with 403** any other host or email, a missing token, a foreign `Origin`, and any method except GET or HEAD without an `Origin`.
- **t3nfold still applies its own checks.** The proxy rewrites the host and an accepted origin to the local address. It drops `Cf-*` headers and every cookie except t3nfold's, and marks t3nfold's cookie `Secure`.
- **502** means t3nfold is not running on port 4191.

WebSockets are not proxied; t3nfold's page does not use them. Test with `node --test tests/phone.test.mjs`.
