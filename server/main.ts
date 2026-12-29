import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { connectMysql } from './db.ts'
import { SessionStore } from './sessions.ts'

const port = Number(process.env.PORT ?? 5174)
const dev = process.env.ADMIN_DEV === '1'

const allowedHosts = [`localhost:${port}`, `127.0.0.1:${port}`]
if (dev) allowedHosts.push('localhost:5173', '127.0.0.1:5173')

const distDir = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
if (!dev && !existsSync(resolve(distDir, 'index.html'))) {
  console.log('Run npm run build first.')
  process.exit(1)
}

const store = new SessionStore({ connect: connectMysql })
const server = createServer(createApp({ store, allowedHosts, staticDir: dev ? null : distDir }))

server.listen(port, '127.0.0.1', () => {
  console.log(`RustQL Admin: http://localhost:${dev ? 5173 : port}`)
})

setInterval(() => void store.sweep(), 60_000).unref()
