// 只改網頁程式時，沿用線上網站目前的資料，不重新抓取（推送後幾分鐘內就能部署）
//   node scripts/reuse-live.mjs https://<帳號>.github.io/<repo>/
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SHARDS } from '../public/js/text.js'

const base = String(process.argv[2] || '').replace(/\/?$/, '/')
const OUT = path.resolve(import.meta.dirname, '../public/data')

async function get(file) {
  const r = await fetch(base + 'data/' + file, { signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw new Error(`${file} HTTP ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

const games = await get('games.json')
JSON.parse(games) // 確認是完整的 JSON 才用
await mkdir(path.join(OUT, 'd'), { recursive: true })
await writeFile(path.join(OUT, 'games.json'), games)
for (let i = 0; i < SHARDS; i++) await writeFile(path.join(OUT, 'd', `${i}.json`), await get(`d/${i}.json`))
console.log('沿用線上資料', base)
