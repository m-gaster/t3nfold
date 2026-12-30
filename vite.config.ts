import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const target = 'http://127.0.0.1:' + (process.env.RELAY_PORT || 4189)

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: '../build/page',
    emptyOutDir: true,
    // Fixed names, because the server only serves the files it lists.
    rolldownOptions: { output: { entryFileNames: 'app.js', assetFileNames: '[name][extname]' } },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target,
        changeOrigin: true,
        // Only the dev page's own origin is translated, so the server still refuses other sites.
        configure: (proxy) =>
          void proxy.on('proxyReq', (req, incoming) => {
            const port = incoming.socket.localPort
            const host = incoming.headers.host
            if ((host === `127.0.0.1:${port}` || host === `localhost:${port}`) &&
                incoming.headers.origin === 'http://' + host)
              req.setHeader('origin', target)
          }),
      },
      // The page renews its session with fetch('/'), which must reach the server. Opening the page stays with Vite.
      '^/$': {
        target,
        changeOrigin: true,
        bypass: (req) => (req.headers.accept?.includes('text/html') ? req.url : undefined),
      },
    },
  },
})
