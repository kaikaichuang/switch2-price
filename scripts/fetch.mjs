// 抓取台灣、香港、日本、美國 eShop 的 Switch 2 與 Switch 遊戲與價格，合併成同一份遊戲資料。
//   node scripts/fetch.mjs
//   US_LIMIT=300 node scripts/fetch.mjs   每次最多補查幾個美國商品頁（結果會快取）
// 輸出：public/data/games.json（清單）、public/data/d/*.json（詳細資料、截圖、評價）、
//       data/history.json（價格歷史）、data/match-report.json
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import * as OpenCC from 'opencc-js'
import { norm, codeCore, englishParts, slugify, shard, SHARDS } from '../public/js/text.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'public/data')
const CACHE = path.join(ROOT, 'data/cache')
const UA = 'Mozilla/5.0 (compatible; switch2-price/0.2)'
const REGIONS = ['TW', 'HK', 'JP', 'US']
const LANG = { TW: 'zh', HK: 'zh', JP: 'ja', US: 'en' }
const US_LIMIT = Number(process.env.US_LIMIT || 300)
const US_MINUTES = Number(process.env.US_MINUTES || 8) // 美國補查最多花幾分鐘，時間到就停，剩下的下次再查
const STEAM_MINUTES = Number(process.env.STEAM_MINUTES || 10) // Steam 評價每次最多查幾分鐘

// 成人、擦邊類遊戲：預設不在列表顯示（搜尋名稱時才出現）。
// 1. 名稱有明確字眼；2. 發行商的作品有三成五以上是這類（例如整批上架的發行商）；3. 台灣分級 15 歲以上且名稱強調女孩、美女
// （「少女」在正常的日系遊戲名稱很常見，例如魔法少女，所以不算）
const ADULT = /hentai|ヘンタイ|\bpant(y|ies)\b|パンツ|パンティ|內褲|waifu|\bsexy\b|セクシー|性感|\blewd|nsfw|erotic|エロ|ecchi|oppai|おっぱい|\bboobs?\b|busty|巨乳|爆乳|\bbikini|ビキニ|比基尼|\bnudes?\b|\bnaked\b|ヌード|裸體|\bmilf\b|succubus|サキュバス|魅魔|\bstrip(ping)?\b|脫衣|\bharem\b|ハーレム|後宮|お色気|色情/i
const GIRLY = /\bgirls?\b|\bgals?\b|美少女|美女|女友|女孩|girlfriend|\bbeaut(y|ies)\b|\bhot\b|ギャル|美人/i
const PREFIX = { ns2: '', ns2e: 'E', ns1: 'S' } // 三種平台的代碼會撞號，鍵加前綴分開
const IMG = {
  c: 'https://images.ctfassets.net/o5v89n4kg6h4/',
  u: 'https://assets.nintendo.com/image/upload/c_fill,w_400,h_225/f_jpg,q_70/',
  j: 'https://img-eshop.cdn.nintendo.net/i/',
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const readJSON = async (f, d) => existsSync(f) ? JSON.parse(await readFile(f, 'utf8')) : d
const writeJSON = (f, v, pretty) => writeFile(f, JSON.stringify(v, null, pretty ? 1 : 0) + '\n')

// 任天堂的 API 偶爾會短暫回 HTTP 500，預設重試 5 次、間隔逐步拉長
async function get(url, type = 'json', tries = 5, timeout = 45000) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(timeout) })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      return type === 'json' ? await r.json() : await r.text()
    } catch (e) {
      if (i >= tries) throw new Error(`${url} → ${e.message}`)
      await sleep(Math.min(20000, 800 * 2 ** i))
    }
  }
}

async function pool(items, n, fn) {
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k) }
  }))
}

// ---------- 台灣 / 香港：任天堂官網（中文名、nsuid、代碼、支援語言） ----------
async function fetchLineup(region) {
  const base = `https://www.nintendo.com/${region}/api/games/switch2`
  const first = await get(base)
  const pages = Math.ceil(first.total / first.items.length)
  const items = [...first.items]
  for (let p = 2; p <= pages; p++) {
    await sleep(250)
    items.push(...(await get(`${base}?spage=${p}`)).items)
  }
  log(`${region.toUpperCase()} Switch 2 清單 ${items.length}/${first.total}`)
  return items
}

// Switch 一代沒有清單 API，用站內搜尋（關鍵字留一個空白）列出全部
async function fetchSwitch1(region) {
  const base = `https://www.nintendo.com/${region}/api/search?k=%20&directory=software&hardware=switch&size=100`
  // 搜尋最多只能翻到第 10,000 筆：預設是新到舊，超過的部分改用舊到新（任何 sort 參數都是舊到新）補齊
  const first = await get(`${base}&p=1`)
  const total = first.total
  const items = [...first.items]
  for (let p = 2; p <= Math.min(100, Math.ceil(total / 100)); p++) {
    await sleep(200)
    items.push(...(await get(`${base}&p=${p}`)).items)
  }
  for (let p = 1; p <= Math.ceil((total - 10000) / 100) + 1 && total > 10000; p++) {
    await sleep(200)
    items.push(...(await get(`${base}&sort=old&p=${p}`)).items)
  }
  const seen = new Set()
  const uniq = items.filter(x => !seen.has(x.nsuid) && seen.add(x.nsuid))
  log(`${region.toUpperCase()} Switch 清單 ${uniq.length}/${total}`)
  return uniq.filter(x => x.hardwareCategory === 'Nintendo Switch')
}

// ---------- 日本：任天堂官方軟體搜尋 ----------
async function fetchJP(hard, prefix) {
  const items = []
  for (let page = 1; ; page++) {
    const d = await get(`https://search.nintendo.jp/nintendo_soft/search.json?opt_hard=${hard}&limit=300&page=${page}`)
    for (const x of d.result.items) {
      if (!String(x.sform).startsWith(prefix) || !String(x.nsuid).startsWith('7001')) continue
      items.push(x)
    }
    if (page * 300 >= d.result.total || !d.result.items.length) break
    await sleep(250)
  }
  log(`JP ${hard} 遊戲本體 ${items.length}`)
  return items
}

// ---------- 美國：商品頁資料（取得 productCode），結果快取在 data/cache ----------
// 一代遊戲的商品頁多半沒有快取、要 20 秒以上才回應，所以只查：列表頁上的熱門遊戲、英文名猜得到的頁面，
// 每次最多 US_LIMIT 頁，之後的排程再慢慢補。
const US_LISTS = ['games/nintendo-switch-2-games', 'games/nintendo-switch-games', 'games/best-sellers', 'sales-and-deals']

async function usListing(page) {
  const html = await get(`https://www.nintendo.com/us/store/${page}/`, 'text')
  const nd = JSON.parse(html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)[1])
  const keys = new Set()
  const walk = o => {
    if (Array.isArray(o)) o.forEach(walk)
    else if (o && typeof o === 'object') {
      if (o.urlKey && String(o.nsuid).startsWith('7001') && !o.dlcType) keys.add(o.urlKey)
      Object.values(o).forEach(walk)
    }
  }
  walk(nd.props.pageProps)
  return { buildId: nd.buildId, keys: [...keys].filter(k => /-switch(-2)?$/.test(k)) }
}

async function fetchUS(slugs) {
  const lists = []
  for (const page of US_LISTS) { try { lists.push(await usListing(page)) } catch (e) { log('US 列表失敗', page, e.message) } }
  const buildId = lists[0].buildId
  const cacheFile = path.join(CACHE, 'us-products.json')
  const cache = await readJSON(cacheFile, {})
  const all = [...new Set([...lists.flatMap(l => l.keys), ...slugs])]
  const todo = all.filter(s => !cache[s])
  const now = todo.slice(0, US_LIMIT)
  log(`US 商品 ${all.length}，已快取 ${all.length - todo.length}，這次補查 ${now.length}，剩 ${todo.length - now.length}`)
  let done = 0
  const deadline = Date.now() + US_MINUTES * 60e3
  await pool(now, 3, async slug => {
    if (Date.now() > deadline) return
    try {
      const d = await get(`https://www.nintendo.com/_next/data/${buildId}/us/store/products/${slug}.json`, 'json', 1, 40000)
      const st = d.pageProps?.initialApolloState || {}
      const p = Object.values(st).find(o => o?.productCode && o?.urlKey === slug) || Object.values(st).find(o => o?.productCode)
      if (!p) cache[slug] = { missing: true }
      else if (slug.endsWith('-switch-2')) {
        cache[slug] = {
          name: p.name, nsuid: p.nsuid, code: p.productCode, langs: p.supportedLanguages || [],
          release: p.releaseDate, publisher: p.softwarePublisher, desc: String(p.description || '').slice(0, 4000),
          img: p.productImage?.publicId || null,
        }
      } else cache[slug] = { name: p.name, nsuid: p.nsuid, code: p.productCode }
    } catch (e) { if (/HTTP 404/.test(e.message)) cache[slug] = { missing: true } }
    if (++done % 100 === 0) { log(`US 補查 ${done}/${now.length}`); await writeJSON(cacheFile, cache) }
  })
  await writeJSON(cacheFile, cache)
  log(`US 補查完成 ${done}/${now.length}${Date.now() > deadline ? '（時間到，其餘下次再查）' : ''}`)
  return all.map(s => ({ slug: s, ...cache[s] })).filter(p => p.code && String(p.nsuid).startsWith('7001'))
}

// ---------- Steam：同名 PC 版的 Metacritic 媒體評分與 Steam 玩家推薦數（快取在 data/cache/steam.json） ----------
const SUFFIX = /\s*[-–—:]?\s*(nintendo switch(™)?\s*2\s*edition|for nintendo switch|switch edition)\s*$/i
const EDITION = /\s*[-–—:]?\s*((ultimate|definitive|complete|deluxe|special|enhanced|gold|digital deluxe|game of the year|goty|director'?s cut)\s+)?edition\s*$/i
const steamKeys = n => { const a = String(n).replace(/[™®©]/g, '').replace(SUFFIX, ''); return [norm(a), norm(a.replace(EDITION, ''))] }

async function fetchSteam(cands) {
  const file = path.join(CACHE, 'steam.json')
  const cache = await readJSON(file, {})
  const today = new Date().toISOString().slice(0, 10)
  const age = d => (Date.parse(today) - Date.parse(d || '2000-01-01')) / 864e5
  const todo = cands.filter(c => { const s = cache[c.id]; return !s || (s.a ? age(s.d) > 30 : age(s.d) > 90) })
  const deadline = Date.now() + STEAM_MINUTES * 60e3
  let n = 0, hit = 0
  for (const c of todo) {
    if (Date.now() > deadline) break
    try {
      let appid = cache[c.id]?.a
      if (!appid) {
        const r = await get(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(c.name)}&cc=TW&l=tchinese`, 'json', 2, 20000)
        await sleep(1600)
        const [exact, loose] = steamKeys(c.name)
        const items = (r.items || []).filter(i => i.type === 'app')
        const m = items.find(i => steamKeys(i.name)[0] === exact) || items.find(i => steamKeys(i.name)[1] === loose)
        appid = m ? m.id : 0
      }
      if (!appid) { cache[c.id] = { a: 0, d: today }; n++; continue }
      const r = await get(`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=metacritic,recommendations&cc=tw`, 'json', 2, 20000)
      await sleep(1600)
      const d = r?.[appid]?.data || {}
      cache[c.id] = { a: appid, d: today, m: d.metacritic?.score || 0, r: d.recommendations?.total || 0 }
      n++; hit++
    } catch (e) { log('Steam 失敗', c.name, e.message); await sleep(5000) }
  }
  await writeJSON(file, cache)
  log(`Steam 查詢 ${n}（對上 ${hit}），待查 ${Math.max(0, todo.length - n)}`)
  return cache
}

// Steam 台灣區價格會常變，每次更新都重查（一次最多 100 款）
async function fetchSteamPrices(appids) {
  const out = {}
  const ids = [...new Set(appids)]
  for (let i = 0; i < ids.length; i += 100) {
    try {
      const r = await get(`https://store.steampowered.com/api/appdetails?appids=${ids.slice(i, i + 100).join(',')}&cc=tw&filters=price_overview`, 'json', 2, 30000)
      for (const [id, v] of Object.entries(r || {})) {
        const p = v?.data?.price_overview
        if (p?.currency === 'TWD') out[id] = [p.final / 100, p.initial / 100, p.discount_percent || 0]
      }
    } catch (e) { log('Steam 價格失敗', e.message) }
    await sleep(1600)
  }
  log(`Steam 台灣價格 ${Object.keys(out).length}/${ids.length}`)
  return out
}

// ---------- 價格與匯率 ----------
async function fetchPrices(country, ids) {
  const out = {}
  const list = [...new Set(ids)]
  for (let i = 0; i < list.length; i += 50) {
    const d = await get(`https://api.ec.nintendo.com/v1/price?country=${country}&lang=${LANG[country]}&ids=${list.slice(i, i + 50).join(',')}`)
    for (const p of d.prices) {
      const reg = p.regular_price && Number(p.regular_price.raw_value)
      const sale = p.discount_price && Number(p.discount_price.raw_value)
      out[p.title_id] = { st: p.sales_status, reg: reg || 0, now: sale || reg || 0, end: p.discount_price?.end_datetime || null }
    }
    await sleep(200)
  }
  log(`${country} 價格 ${Object.values(out).filter(p => p.now).length}/${list.length}`)
  return out
}

async function fetchFx() {
  const d = await get('https://open.er-api.com/v6/latest/USD')
  return { date: d.time_last_update_utc, perUSD: { USD: 1, TWD: d.rates.TWD, HKD: d.rates.HKD, JPY: d.rates.JPY } }
}

// ---------- 從官方說明擷取 Switch 2 強化項目（附原文節錄當證據） ----------
const FEATURE_RULES = [
  ['120fps', /120\s*fps|120\s*フレーム/i],
  ['60fps', /60\s*fps|60\s*フレーム/i],
  ['4K', /4K/],
  ['HDR', /HDR/],
  ['畫質提升', /高解像度|解像度が向上|higher resolution|improved resolution|enhanced visuals|グラフィック.{0,8}向上/i],
  ['幀率提升', /フレームレート.{0,12}(向上|なめらか|滑らか)|(smoother|improved|higher) frame ?rate/i],
  ['滑鼠操作', /マウス操作|マウス機能|mouse controls?/i],
  ['GameShare', /ゲームシェア|GameShare/],
  ['GameChat', /ゲームチャット|GameChat/],
]
// 取出命中位置所在的那一句（太長就截斷在空白處）
function sentence(text, a, b) {
  const END = /[。！？!?\n]|\.\s/g
  let start = 0
  for (const m of text.slice(0, a).matchAll(END)) start = m.index + m[0].length
  END.lastIndex = b
  const e = END.exec(text)
  let end = e ? e.index + 1 : text.length
  if (a - start > 80) { start = text.lastIndexOf(' ', a - 60) + 1 || a - 60 }
  if (end - b > 100) { end = text.indexOf(' ', b + 80); if (end < 0) end = b + 80 }
  const pre = start > 0 && !/[。！？!?\n.]\s*$/.test(text.slice(0, start)) ? '…' : ''
  const post = end < text.length && !/[。！？!?.]$/.test(text.slice(0, end)) ? '…' : ''
  return pre + text.slice(start, end).replace(/\s+/g, ' ').trim() + post
}

function features(texts) {
  const out = []
  for (const [name, re] of FEATURE_RULES) {
    for (const { src, text } of texts) {
      const m = text && text.match(re)
      if (!m) continue
      out.push({ f: name, src, q: sentence(text, m.index, m.index + m[0].length) })
      break
    }
  }
  return out
}

const isEdition = t => /Nintendo Switch(™)? 2 Edition|ニンテンドースイッチ\s*2\s*エディション/i.test(String(t))
const isoDay = d => d ? String(d).slice(0, 10) : null
const jpDay = s => { const m = String(s || '').match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null }
const LANG_CODE = [
  ['tc', /Traditional Chinese|zh_TW/], ['sc', /Simplified Chinese|zh_CN/], ['ja', /^Japanese$|^ja$/], ['en', /English|^en(_US)?$/],
  ['ko', /Korean|^ko$/], ['fr', /French|^fr(_US)?$/], ['de', /German|^de$/], ['es', /Spanish|^es(_US)?$/], ['it', /Italian|^it$/],
  ['pt', /Portuguese|^pt(_US)?$/], ['ru', /Russian|^ru$/], ['nl', /Dutch|^nl$/], ['pl', /Polish|^pl$/], ['th', /Thai|^th$/],
]
const langCodes = list => LANG_CODE.filter(([, re]) => list.some(l => re.test(l))).map(([c]) => c)
const imgKey = (ctf, us, jp) => ctf ? 'c' + ctf.replace(IMG.c, '').replace(/\?.*$/, '') : us ? 'u' + us : jp ? 'j' + jp : null
const epoch = iso => iso ? Math.round(Date.parse(iso) / 1000) : 0
const ST = { onsale: undefined, pre_order: 'p', unreleased: 'u', not_found: 'n', sales_termination: 't' }

async function main() {
  await mkdir(OUT, { recursive: true }); await mkdir(CACHE, { recursive: true })
  const links = await readJSON(path.join(ROOT, 'data/links.json'), {})
  const aliases = await readJSON(path.join(ROOT, 'data/aliases.json'), {})
  const overrides = await readJSON(path.join(ROOT, 'data/overrides.json'), {})

  const tw = [...await fetchLineup('tw'), ...await fetchSwitch1('tw')]
  const hk = [...await fetchLineup('hk'), ...await fetchSwitch1('hk')]
  const jp = [...await fetchJP('05_BEE', 'BEE_'), ...await fetchJP('1_HAC', 'HAC_')]
  const fx = await fetchFx()

  // 依代碼分組；沒有代碼的用 nsuid（台灣與香港共用 nsuid）。
  // 三種平台的代碼會撞號（曠野之息 Switch 版、NS2 Edition 與瑪利歐賽車世界都是 AAAAA），鍵加上平台前綴。
  const games = new Map()
  const byNsuid = new Map()
  const group = (code, nsuid, ns) => {
    let key = codeCore(code)
    if (key) key = PREFIX[ns] + key
    if (!key && byNsuid.has(nsuid)) return byNsuid.get(nsuid)
    key ||= 'N' + nsuid
    if (!games.has(key)) games.set(key, { key, id: key.toLowerCase(), ns, code: code ? String(code).toUpperCase() : null, src: {} })
    const g = games.get(key)
    if (nsuid) byNsuid.set(nsuid, g)
    return g
  }
  const pick = (g, region, entry, title) => {
    const cur = g.src[region]
    if (!cur || String(title).length < String(cur.title).length) g.src[region] = { ...entry, title }
  }
  const nsOf = hw => hw === 'Nintendo Switch 2 Edition' ? 'ns2e' : hw === 'Nintendo Switch' ? 'ns1' : 'ns2'

  // 台灣與香港共用 nsuid：一邊缺代碼時借用另一邊的；沒代碼又同名的視為重複登記
  const codeOf = new Map()
  for (const x of [...tw, ...hk]) if (codeCore(x.softCode)) codeOf.set(String(x.nsuid), x.softCode)
  const byTitle = new Map()
  for (const [region, items] of [['TW', tw], ['HK', hk]]) {
    const withCode = items.map(x => ({ ...x, softCode: codeCore(x.softCode) ? x.softCode : codeOf.get(String(x.nsuid)) || null }))
    withCode.sort((a, b) => Boolean(b.softCode) - Boolean(a.softCode))
    for (const x of withCode) {
      if (!String(x.nsuid).startsWith('7001')) continue
      const ns = nsOf(x.hardwareCategory)
      const t = ns + norm(x.title)
      const g = !x.softCode && byTitle.get(t) || group(x.softCode, x.nsuid, ns)
      byTitle.set(t, g)
      pick(g, region, { nsuid: x.nsuid, x }, x.title)
    }
  }
  // 手動追蹤的商品（官網清單沒有的組合商品等）：data/extra.json
  // [{ "nsuid": "70070000xxxxxx", "name": "商品名稱", "platform": "switch" 或 "switch2", "regions": ["TW", "HK"] }]
  for (const e of await readJSON(path.join(ROOT, 'data/extra.json'), [])) {
    if (!/^70\d{12}$/.test(String(e.nsuid)) || !e.name) continue
    const key = 'X' + e.nsuid
    const g = { key, id: key.toLowerCase(), ns: e.platform === 'switch2' ? 'ns2' : 'ns1', code: null, src: {}, bundle: true }
    games.set(key, g)
    for (const r of e.regions || ['TW', 'HK']) g.src[r] = { nsuid: String(e.nsuid), x: { title: e.name }, title: e.name }
  }

  // 日本：Switch 2 全收；一代只接到台港有上架的遊戲
  for (const x of jp) {
    if (!codeCore(x.icode)) continue
    const ns = x.hard === '1_HAC' ? 'ns1' : isEdition(x.title) ? 'ns2e' : 'ns2'
    const key = PREFIX[ns] + codeCore(x.icode)
    if (ns === 'ns1' && !games.has(key)) continue
    pick(group(x.icode, null, ns), 'JP', { nsuid: x.nsuid, x }, x.title)
  }

  // 美國：Switch 2 查全部；一代先查英文名猜得到的頁面，其餘逐次補查（有快取）
  const sitemap = await get('https://www.nintendo.com/us/store/sitemap.xml', 'text')
  const usSlugs = [...sitemap.matchAll(/products\/([a-z0-9-]+-switch(?:-2)?)\//g)].map(m => m[1])
  const DLC = /(^|-)(dlc|pass|pack|bundle|expansion|costume|outfit|skin|season|coins?|currency|points|add-on|soundtrack|ost|upgrade|episode|chapter|vol|set|kit|wallpaper|avatar|voucher|cosmetic|booster|demo)(-|$)/
  const game2 = usSlugs.filter(s => s.endsWith('-switch-2') && !DLC.test(s.replace(/-switch-2$/, '')))
  const set1 = new Set(usSlugs.filter(s => /-switch$/.test(s))), set2 = new Set(game2)
  const guesses = []
  for (const g of games.values()) {
    for (const e of [g.src.TW?.title, g.src.HK?.title, g.src.JP?.title].flatMap(englishParts)) {
      const s = slugify(e) + (g.ns === 'ns1' ? '-switch' : '-switch-2')
      if (set1.has(s) || set2.has(s)) guesses.push(s)
    }
  }
  for (const v of Object.values(links)) if (v.us) guesses.push(v.us)
  const us = await fetchUS([...game2, ...guesses])

  // 手動對應（data/links.json）：{ "台灣 nsuid 或遊戲 id": { "jp": "JP nsuid", "us": "US slug" } }
  const manualJP = new Map(), manualUS = new Map()
  for (const [k, v] of Object.entries(links)) {
    const g = games.get(k.toUpperCase()) || byNsuid.get(k)
    if (!g) continue
    if (v.jp) manualJP.set(String(v.jp), g)
    if (v.us) manualUS.set(v.us, g)
  }
  for (const x of jp) {
    const g = manualJP.get(String(x.nsuid))
    if (g && !g.src.JP) g.src.JP = { nsuid: x.nsuid, x, title: x.title }
  }
  const enIndex = new Map()
  for (const g of games.values()) {
    for (const e of [g.src.TW?.title, g.src.HK?.title, g.src.JP?.title].flatMap(englishParts)) enIndex.set(g.ns + norm(e), g)
  }
  for (const p of us) {
    // 網址結尾 -switch-2 是 Switch 2 商品（代碼 BEE 開頭為原生，HAC 開頭為 NS2 Edition），-switch 是一代
    const ns = p.slug.endsWith('-switch-2') ? (/^BEE/.test(p.code) ? 'ns2' : 'ns2e') : 'ns1'
    let g = manualUS.get(p.slug) || games.get(PREFIX[ns] + codeCore(p.code)) || enIndex.get(ns + norm(p.name))
    if (!g && ns !== 'ns1') g = group(p.code, null, ns)
    if (g) pick(g, 'US', { nsuid: p.nsuid, x: p }, p.name)
  }

  // 價格
  const ids = r => [...games.values()].map(g => g.src[r]?.nsuid).filter(Boolean)
  const prices = {}
  for (const r of REGIONS) prices[r] = await fetchPrices(r, ids(r))

  // 搜尋用的字表：簡體字、日文漢字（転、歩、険…）都對應到繁體，例如「大逆轉裁判」也能找到日文名「大逆転裁判」
  const t2cn = OpenCC.Converter({ from: 'tw', to: 'cn' })
  const j2tw = OpenCC.Converter({ from: 'jp', to: 'tw' })
  const s2t = {}
  const histFile = path.join(ROOT, 'data/history.json')
  const hist = await readJSON(histFile, await readJSON(path.join(OUT, 'history.json'), {}))
  const generatedAt = new Date().toISOString()
  const today = generatedAt.slice(0, 10)

  const list = []
  const detail = Array.from({ length: SHARDS }, () => ({}))
  const meta = new Map() // 給成人擦邊類判斷、Steam 查詢用
  const dets = new Map()
  for (const g of games.values()) {
    const { TW: t, HK: h, JP: j, US: u } = g.src
    if (!t && !h && !j && !u) continue
    const tx = t?.x, hx = h?.x, jx = j?.x, ux = u?.x
    const names = { tw: tx?.title || null, hk: hx?.title || null, ja: jx?.title || null, en: ux?.name || englishParts(tx?.title || hx?.title || jx?.title)[0] || null }
    for (const c of Array.from((names.tw || '') + (names.hk || ''))) {
      const sc = t2cn(c)
      if (sc !== c && sc.length === 1) s2t[sc] = c
    }
    for (const c of Array.from(names.ja || '')) {
      const tc = j2tw(c)
      if (tc !== c && tc.length === 1 && !s2t[c]) s2t[c] = tc
    }
    const langs = langCodes([...(tx?.supportedLanguages || []), ...(hx?.supportedLanguages || []), ...(ux?.langs || []), ...(jx?.lang || [])])
    const cats = [...(tx?.category || []), ...(hx?.category || [])]
    const pkg = cats.length ? cats.includes('盒裝版') : jx ? !/^ダウンロード/.test(jx.sform_n || '') : null
    const ov = overrides[g.id] || {}
    const feats = g.ns === 'ns1' ? [] : features([
      { src: 'JP 官方說明', text: jx ? `${jx.title}\n${jx.text || ''}` : '' },
      { src: 'US 官方說明', text: ux ? `${ux.name}\n${ux.desc || ''}` : '' },
      { src: '台灣官網名稱', text: tx?.title || '' },
    ])
    for (const f of ov.features || []) if (!feats.some(x => x.f === f.f)) feats.push({ src: '手動補充', ...f })

    const p = {}, ns = {}
    let atLow = false // 任一區目前是歷史最低價（價格有變動過才算）
    for (const reg of REGIONS) {
      const s = g.src[reg]
      if (!s) continue
      const q = prices[reg][s.nsuid] || { st: 'unknown', now: 0, reg: 0 }
      ns[reg] = String(s.nsuid)
      p[reg] = [q.now, q.reg, epoch(q.end)]
      if (ST[q.st]) p[reg].push(ST[q.st])
      if (q.now) {
        const hh = ((hist[g.id] ||= {})[reg] ||= [])
        if (!hh.length || hh[hh.length - 1][1] !== q.now) hh.push([today, q.now])
        const vals = hh.map(x => x[1])
        if (vals.length > 1 && q.now <= Math.min(...vals) && q.now < Math.max(...vals)) atLow = true
      }
    }
    const rels = [['TW', isoDay(tx?.releaseDate)], ['HK', isoDay(hx?.releaseDate)], ['JP', jpDay(jx?.sdate)], ['US', isoDay(ux?.release)]].filter(x => x[1])
    const [relFrom, release] = rels[0] || [null, null]
    const flags = [
      langs.includes('tc') && 't', langs.includes('sc') && 's', pkg === false && 'd', pkg === true && 'p',
      Number(jx?.upgrade) === 1 && 'u', cats.includes('體驗版') && 'v', tx?.releaseDateUndecided && 'b', atLow && 'h', g.bundle && 'g',
    ].filter(Boolean).join('')
    const rec = { id: g.id, k: g.ns, n: names.tw || names.hk || names.en || names.ja }
    if (names.hk && names.hk !== rec.n) rec.h = names.hk
    if (names.ja && names.ja !== rec.n) rec.j = names.ja
    if (names.en && names.en !== rec.n) rec.e = names.en
    if (aliases[g.id]) rec.a = aliases[g.id]
    if (flags) rec.f = flags
    if (feats.length) rec.x = feats.map(f => f.f)
    if (release) rec.r = release
    const img = imgKey(tx?.imageHero?.url || hx?.imageHero?.url, ux?.img, jx?.iurl)
    if (img) rec.i = img
    rec.p = p
    list.push(rec)

    const det = { ns }
    if (u?.x.slug) det.us = u.x.slug
    const code = g.code || (ux?.code ? ux.code.slice(-5) : null)
    if (code) det.c = code
    const pub = tx?.publisher || hx?.publisher || jx?.maker || ux?.publisher
    if (pub) det.pub = pub
    if (relFrom) det.rf = relFrom
    if (langs.length) det.l = langs
    if (jx?.genre?.length) det.g = jx.genre
    if (feats.length) det.ft = feats.map(({ f, src }) => ({ f, src }))
    if (ov.note) det.no = ov.note
    if (hist[g.id]) det.hi = hist[g.id]
    // 截圖、影片來自日本官方資料（介紹文字只有日文、英文，網站不顯示，所以不存）
    if (jx?.sslurl?.length) det.sh = jx.sslurl.slice(0, 8)
    const yt = [...new Set((jx?.mvurl || []).map(u => String(u).match(/(?:v=|youtu\.be\/)([\w-]{11})/)?.[1]).filter(Boolean))]
    if (yt.length) det.yt = yt.slice(0, 4)
    detail[shard(g.id)][g.id] = det
    dets.set(g.id, det)
    meta.set(g.id, { pub: pub || '', names: Object.values(names).filter(Boolean).join(' / '), age: parseInt(tx?.rating) || 0 })
  }

  // 成人擦邊類：加上 m 旗標
  const byPub = {}
  for (const r of list) {
    const m = meta.get(r.id)
    const s = (byPub[m.pub] ||= { all: 0, hit: 0 })
    s.all++
    if (ADULT.test(m.names)) s.hit++
  }
  const adultPub = new Set(Object.entries(byPub).filter(([p, s]) => p && s.hit >= 5 && s.hit / s.all >= 0.35).map(([p]) => p))
  let adultN = 0
  for (const r of list) {
    const m = meta.get(r.id)
    if (ADULT.test(m.names) || adultPub.has(m.pub) || (m.age >= 15 && GIRLY.test(m.names))) { r.f = (r.f || '') + 'm'; adultN++ }
  }
  log(`成人擦邊類 ${adultN} 款（整批判定的發行商：${[...adultPub].join('、') || '無'}）`)

  // Steam 評價：只查有英文名的遊戲，Switch 2、特價中、有繁中的優先
  const enName = r => r.e || (/^[\x20-\x7e™®]+$/.test(r.n) ? r.n : englishParts(r.n)[0])
  const onSale = r => Object.values(r.p).some(q => q[0] && q[0] < q[1])
  const cands = list.filter(r => !r.f?.includes('m') && enName(r))
    .map(r => ({ id: r.id, name: enName(r), pri: (r.k !== 'ns1' ? 4 : 0) + (onSale(r) ? 2 : 0) + (r.f?.includes('t') ? 1 : 0) }))
    .sort((a, b) => b.pri - a.pri)
  const steam = await fetchSteam(cands)
  const matched = cands.filter(c => steam[c.id]?.a)
  const sp = await fetchSteamPrices(matched.map(c => steam[c.id].a))
  for (const c of matched) {
    const s = steam[c.id]
    dets.get(c.id).st = { a: s.a, m: s.m, r: s.r, ...(sp[s.a] ? { p: sp[s.a] } : {}) }
  }

  list.sort((a, b) => String(b.r).localeCompare(String(a.r)))

  // 寫檔：清單一款一行；詳細資料分片
  const head = JSON.stringify({ generatedAt, fx, s2t, img: IMG })
  await writeFile(path.join(OUT, 'games.json'), head.slice(0, -1) + ',"games":[\n' + list.map(r => JSON.stringify(r)).join(',\n') + '\n]}\n')
  await rm(path.join(OUT, 'd'), { recursive: true, force: true })
  await mkdir(path.join(OUT, 'd'))
  for (let i = 0; i < SHARDS; i++) await writeJSON(path.join(OUT, 'd', `${i}.json`), detail[i])
  await writeJSON(histFile, hist)
  await rm(path.join(OUT, 'history.json'), { force: true })

  // 比對報告：台灣有上架、但沒對上日本或美國的遊戲，方便補 data/links.json
  const report = list.filter(g => g.p.TW && (!g.p.JP || !g.p.US)).map(g => ({ id: g.id, tw: g.n, missing: ['JP', 'US'].filter(r => !g.p[r]) }))
  await writeJSON(path.join(ROOT, 'data/match-report.json'), report, true)

  const n = (f) => list.filter(f).length
  log(`完成：${list.length} 款（Switch 2 ${n(g => g.k !== 'ns1')}，Switch ${n(g => g.k === 'ns1')}）｜TW ${n(g => g.p.TW)} HK ${n(g => g.p.HK)} JP ${n(g => g.p.JP)} US ${n(g => g.p.US)}｜特價中 ${n(g => Object.values(g.p).some(q => q[0] && q[0] < q[1]))}`)
}

main().catch(e => { console.error(e); process.exit(1) })
