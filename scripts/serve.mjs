// 本地預覽：node scripts/serve.mjs [port] [資料夾，預設 public]，開啟 http://localhost:8080
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', process.argv[3] || 'public')
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' }
const port = Number(process.argv[2] || process.env.PORT || 8080)

createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = path.join(ROOT, url.endsWith('/') ? url + 'index.html' : url)
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return }
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }).end(body)
  } catch { res.writeHead(404).end('not found') }
}).listen(port, () => console.log(`http://localhost:${port}`))
