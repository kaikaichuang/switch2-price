// 抓取台灣、香港、日本、美國 eShop 的 Switch 2 遊戲與價格，合併成同一份遊戲資料。
//   node scripts/fetch.mjs
// 輸出：public/data/games.json、public/data/history.json、data/match-report.json
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import * as OpenCC from 'opencc-js'
import { norm, codeCore, englishParts, slugify } from '../public/js/text.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const OUT = path.join(ROOT, 'public/data')
const CACHE = path.join(ROOT, 'data/cache')
const UA = 'Mozilla/5.0 (compatible; switch2-price/0.1)'
const REGIONS = ['TW', 'HK', 'JP', 'US']
const LANG = { TW: 'zh', HK: 'zh', JP: 'ja', US: 'en' }

const sleep = ms => new Promise(r => setTimeout(r, ms))
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
const readJSON = async (f, d) => existsSync(f) ? JSON.parse(await readFile(f, 'utf8')) : d
const writeJSON = (f, v, pretty) => writeFile(f, JSON.stringify(v, null, pretty ? 1 : 0) + '\n')

async function get(url, type = 'json', tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(30000) })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      if (type === 'json') return await r.json()
      if (type === 'buf') return Buffer.from(await r.arrayBuffer())
      return await r.text()
    } catch (e) {
      if (i >= tries) throw new Error(`${url} → ${e.message}`)
      await sleep(800 * 2 ** i)
    }
  }
}

async function pool(items, n, fn) {
  const out = []
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k) }
  }))
  return out
}

// ---------- 台灣 / 香港：任天堂官網 Switch 2 軟體一覽（中文名、nsuid、代碼、支援語言） ----------
async function fetchLineup(region) {
  const base = `https://www.nintendo.com/${region}/api/games/switch2`
  const first = await get(base)
  const pages = Math.ceil(first.total / first.items.length)
  const items = [...first.items]
  for (let p = 2; p <= pages; p++) {
    await sleep(250)
    items.push(...(await get(`${base}?spage=${p}`)).items)
  }
  log(`${region.toUpperCase()} 官網清單 ${items.length}/${first.total}`)
  return items
}

// ---------- 日本：任天堂官方軟體搜尋 ----------
async function fetchJP() {
  const items = []
  for (let page = 1; ; page++) {
    const d = await get(`https://search.nintendo.jp/nintendo_soft/search.json?opt_hard=05_BEE&limit=300&page=${page}`)
    items.push(...d.result.items)
    if (items.length >= d.result.total || !d.result.items.length) break
    await sleep(250)
  }
  const games = items.filter(x => String(x.sform).startsWith('BEE_') && String(x.nsuid).startsWith('7001'))
  log(`JP 搜尋 ${items.length} 筆，遊戲本體 ${games.length}`)
  return games
}

// ---------- 美國：Switch 2 遊戲頁內嵌資料 + 個別商品 JSON（取得 productCode） ----------
async function fetchUS(extraSlugs) {
  const html = await get('https://www.nintendo.com/us/store/games/nintendo-switch-2-games/', 'text')
  const nd = JSON.parse(html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)[1])
  const grid = nd.props.pageProps.page.content.merchandisedGrid.flat()
  const list = grid.filter(p => p.platformCode === 'NINTENDO_SWITCH_2' && !p.dlcType && String(p.nsuid).startsWith('7001'))
  const cacheFile = path.join(CACHE, 'us-products.json')
  const cache = await readJSON(cacheFile, {})
  const slugs = [...new Set([...list.map(p => p.urlKey), ...extraSlugs])]
  const todo = slugs.filter(s => !cache[s])
  log(`US 清單 ${list.length} 款，待查商品 ${todo.length}`)
  await pool(todo, 3, async slug => {
    try {
      const d = await get(`https://www.nintendo.com/_next/data/${nd.buildId}/us/store/products/${slug}.json`)
      const st = d.pageProps?.initialApolloState || {}
      const p = Object.values(st).find(o => o?.productCode && o?.urlKey === slug) || Object.values(st).find(o => o?.productCode)
      cache[slug] = p ? {
        name: p.name, nsuid: p.nsuid, code: p.productCode, langs: p.supportedLanguages || [],
        release: p.releaseDate, publisher: p.softwarePublisher, platform: p.platformCode,
        desc: String(p.description || '').slice(0, 4000),
        img: p.productImage?.publicId || null,
      } : { missing: true }
    } catch (e) { log('US 商品失敗', slug, e.message) }
    await sleep(200)
  })
  await writeJSON(cacheFile, cache)
  return slugs.map(s => ({ slug: s, ...cache[s] })).filter(p => p.code && String(p.nsuid).startsWith('7001') && p.platform !== 'NINTENDO_SWITCH')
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
      out[p.title_id] = {
        st: p.sales_status,
        cur: p.regular_price?.currency || null,
        reg: reg || null,
        now: sale || reg || null,
        off: reg && sale ? Math.round((1 - sale / reg) * 100) : 0,
        end: p.discount_price?.end_datetime || null,
      }
    }
    await sleep(300)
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
const usImg = id => id ? `https://assets.nintendo.com/image/upload/c_fill,w_400,h_225/f_jpg,q_70/${id}` : null
const ctfImg = u => u ? u.replace(/\?.*$/, '') + '?w=400&fm=jpg&q=70' : null
const LANG_TC = l => /Traditional Chinese|繁體中文|zh_TW/i.test(l)
const LANG_SC = l => /Simplified Chinese|简体中文|zh_CN/i.test(l)

async function main() {
  await mkdir(OUT, { recursive: true }); await mkdir(CACHE, { recursive: true })
  const links = await readJSON(path.join(ROOT, 'data/links.json'), {})
  const aliases = await readJSON(path.join(ROOT, 'data/aliases.json'), {})
  const overrides = await readJSON(path.join(ROOT, 'data/overrides.json'), {})

  const [tw, hk, jp, fx] = [await fetchLineup('tw'), await fetchLineup('hk'), await fetchJP(), await fetchFx()]

  // 先依代碼分組；沒有代碼的用 nsuid（台灣與香港共用 nsuid）。
  // NS2 Edition 沿用 Switch 1（HAC）的代碼，會和 Switch 2 原生（BEE）撞號，
  // 例如曠野之息 NS2 Edition 與瑪利歐賽車世界都是 AAAAA，所以 Edition 加上 E 前綴。
  const games = new Map()
  const byNsuid = new Map()
  const group = (code, nsuid, ed) => {
    let key = codeCore(code)
    if (key && ed) key = 'E' + key
    if (!key && byNsuid.has(nsuid)) return byNsuid.get(nsuid)
    key ||= 'N' + nsuid
    if (!games.has(key)) games.set(key, { id: key.toLowerCase(), code: code ? String(code).toUpperCase() : null, names: {}, r: {}, src: {} })
    const g = games.get(key)
    if (nsuid) byNsuid.set(nsuid, g)
    return g
  }
  const pick = (g, region, entry, title) => {
    const cur = g.src[region]
    if (!cur || String(title).length < String(cur.title).length) g.src[region] = { ...entry, title }
  }

  // 有代碼的先放；沒代碼的若中文名和已有的遊戲相同，就併進去（官網偶爾重複登記）
  // 台灣與香港共用 nsuid：一邊缺代碼時借用另一邊的
  const codeOf = new Map()
  for (const x of [...tw, ...hk]) if (codeCore(x.softCode)) codeOf.set(String(x.nsuid), x.softCode)
  const byTitle = new Map()
  for (const [region, items] of [['TW', tw], ['HK', hk]]) {
    const withCode = items.map(x => ({ ...x, softCode: codeCore(x.softCode) ? x.softCode : codeOf.get(String(x.nsuid)) || null }))
    const sorted = withCode.sort((a, b) => Boolean(b.softCode) - Boolean(a.softCode))
    for (const x of sorted) {
      if (!String(x.nsuid).startsWith('7001')) continue
      const t = norm(x.title)
      const g = !x.softCode && byTitle.get(t) || group(x.softCode, x.nsuid, x.hardwareCategory === 'Nintendo Switch 2 Edition')
      byTitle.set(t, g)
      pick(g, region, { nsuid: x.nsuid, x }, x.title)
    }
  }
  for (const x of jp) pick(group(x.icode, null, isEdition(x.title)), 'JP', { nsuid: x.nsuid, x }, x.title)

  // 美國：清單上的 + 依英文名猜得到的商品頁
  const sitemap = await get('https://www.nintendo.com/us/store/sitemap.xml', 'text')
  const usSlugs = new Set([...sitemap.matchAll(/products\/([a-z0-9-]+-switch-2)\//g)].map(m => m[1]))
  // 先查英文名猜得到的頁面，再補 sitemap 其餘看起來不是 DLC 的商品（結果會快取，之後只查新上架的）
  const guesses = []
  for (const g of games.values()) {
    for (const e of [g.src.TW?.title, g.src.HK?.title, g.src.JP?.title].flatMap(englishParts)) {
      const s = slugify(e) + '-switch-2'
      if (usSlugs.has(s)) guesses.push(s)
    }
  }
  for (const v of Object.values(links)) if (v.us) guesses.push(v.us)
  const DLC = /(^|-)(dlc|pass|pack|bundle|expansion|costume|outfit|skin|season|coins?|currency|points|add-on|soundtrack|ost|upgrade|episode|chapter|vol|set|kit|wallpaper|avatar|voucher|cosmetic|booster)(-|$)/
  guesses.push(...[...usSlugs].filter(s => !DLC.test(s.replace(/-switch-2$/, ''))))
  const us = await fetchUS(guesses)

  // 手動對應（data/links.json）：{ "TW nsuid 或代碼": { "jp": "JP nsuid", "us": "US slug" } }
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
  // 名稱比對：英文名正規化後相同就視為同一款（給沒有代碼的商品用）
  const enIndex = new Map()
  for (const g of games.values()) {
    for (const e of [g.src.TW?.title, g.src.HK?.title, g.src.JP?.title].flatMap(englishParts)) enIndex.set(norm(e), g)
  }
  for (const p of us) {
    let g = manualUS.get(p.slug)
    if (!g) {
      const key = codeCore(p.code)
      g = key && games.get((isEdition(p.name) ? 'E' : '') + key)
    }
    if (!g) g = enIndex.get(norm(p.name))
    if (!g) g = group(p.code, null, isEdition(p.name))
    pick(g, 'US', { nsuid: p.nsuid, x: p }, p.name)
  }

  // 價格
  const ids = r => [...games.values()].map(g => g.src[r]?.nsuid).filter(Boolean)
  const prices = {}
  for (const r of REGIONS) prices[r] = await fetchPrices(r, ids(r))

  // s2t 對照表：只收錄名稱裡出現的字，讓前端能用簡體搜尋
  const t2cn = OpenCC.Converter({ from: 'tw', to: 'cn' })
  const s2t = {}

  const out = []
  for (const g of games.values()) {
    const { TW: t, HK: h, JP: j, US: u } = g.src
    if (!t && !h && !j && !u) continue
    const tx = t?.x, hx = h?.x, jx = j?.x, ux = u?.x
    const names = { tw: tx?.title || null, hk: hx?.title || null, ja: jx?.title || null, en: ux?.name || englishParts(tx?.title || hx?.title || jx?.title)[0] || null }
    for (const c of Array.from((names.tw || '') + (names.hk || ''))) {
      const sc = t2cn(c)
      if (sc !== c && sc.length === 1) s2t[sc] = c
    }
    const langs = [...new Set([...(tx?.supportedLanguages || []), ...(hx?.supportedLanguages || []), ...(ux?.langs || [])])]
    const jpLangs = jx?.lang || []
    const cats = [...(tx?.category || []), ...(hx?.category || [])]
    const kind = g.id.startsWith('e') || (tx?.hardwareCategory || hx?.hardwareCategory) === 'Nintendo Switch 2 Edition' ? 'ns2e' : 'ns2'
    const pkg = cats.length ? cats.includes('盒裝版') : jx ? jx.sform_n !== 'ダウンロードソフト' : null
    const r = {}
    for (const reg of REGIONS) {
      const s = g.src[reg]
      if (!s) continue
      const p = prices[reg][s.nsuid] || { st: 'unknown' }
      r[reg] = { nsuid: String(s.nsuid), ...p, ...(reg === 'US' ? { slug: s.x.slug } : {}) }
    }
    const ov = overrides[g.id] || {}
    const feats = features([
      { src: 'JP 官方說明', text: jx ? `${jx.title}\n${jx.text || ''}` : '' },
      { src: 'US 官方說明', text: ux ? `${ux.name}\n${ux.desc || ''}` : '' },
      { src: '台灣官網名稱', text: tx?.title || '' },
    ])
    for (const f of ov.features || []) if (!feats.some(x => x.f === f.f)) feats.push({ src: '手動補充', ...f })

    const rels = [['TW', isoDay(tx?.releaseDate)], ['HK', isoDay(hx?.releaseDate)], ['JP', jpDay(jx?.sdate)], ['US', isoDay(ux?.release)]].filter(x => x[1])
    const [relFrom, release] = rels[0] || [null, null]
    out.push({
      id: g.id,
      code: g.code || (ux?.code ? ux.code.slice(-5) : null),
      names,
      kana: jx?.titlek || null,
      alias: aliases[g.id] || [],
      publisher: tx?.publisher || hx?.publisher || jx?.maker || ux?.publisher || null,
      release,
      relFrom,
      tbd: Boolean(tx?.releaseDateUndecided),
      kind,
      pkg,
      digitalOnly: pkg === false,
      upgrade: Number(jx?.upgrade) === 1,
      demo: cats.includes('體驗版'),
      tc: langs.some(LANG_TC) || jpLangs.includes('zh_TW'),
      sc: langs.some(LANG_SC) || jpLangs.includes('zh_CN'),
      langs: langs.length ? langs : jpLangs,
      feats,
      note: ov.note || null,
      genre: jx?.genre || [],
      img: ctfImg(tx?.imageHero?.url || hx?.imageHero?.url) || usImg(ux?.img) || (jx?.iurl ? `https://img-eshop.cdn.nintendo.net/i/${jx.iurl}.jpg` : null),
      r,
    })
  }

  out.sort((a, b) => String(b.release).localeCompare(String(a.release)))
  const generatedAt = new Date().toISOString()

  // 價格歷史：只在價格變動時記一筆，用來算「史低」
  const histFile = path.join(OUT, 'history.json')
  const hist = await readJSON(histFile, {})
  const today = generatedAt.slice(0, 10)
  for (const g of out) {
    for (const [reg, p] of Object.entries(g.r)) {
      if (!p.now) continue
      const h = ((hist[g.id] ||= {})[reg] ||= [])
      const last = h[h.length - 1]
      if (!last || last[1] !== p.now) h.push([today, p.now])
    }
  }

  // 比對報告：哪些台灣上架的遊戲沒對上日本或美國，方便補 data/links.json
  const report = out.filter(g => g.r.TW && (!g.r.JP || !g.r.US)).map(g => ({
    id: g.id, tw: g.names.tw, twNsuid: g.r.TW.nsuid, missing: ['JP', 'US'].filter(r => !g.r[r]),
  }))

  await writeJSON(path.join(OUT, 'games.json'), { generatedAt, fx, s2t, regions: REGIONS, games: out })
  await writeJSON(histFile, hist)
  await writeJSON(path.join(ROOT, 'data/match-report.json'), report, true)
  const n = r => out.filter(g => g.r[r]).length
  log(`完成：${out.length} 款｜TW ${n('TW')} HK ${n('HK')} JP ${n('JP')} US ${n('US')}｜繁中 ${out.filter(g => g.tc).length}｜NS2 Edition ${out.filter(g => g.kind === 'ns2e').length}｜特價中 ${out.filter(g => Object.values(g.r).some(p => p.off > 0)).length}`)
}

main().catch(e => { console.error(e); process.exit(1) })
