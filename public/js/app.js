import { norm, terms, score, englishParts, shard } from './text.js'
import { wishlist } from './store.js'

const $ = (s, el = document) => el.querySelector(s)
const view = $('#view')
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const REGIONS = ['TW', 'HK', 'JP', 'US']
const REG = { TW: '台灣', HK: '香港', JP: '日本', US: '美國' }
const CUR = { TW: 'TWD', HK: 'HKD', JP: 'JPY', US: 'USD' }
const SYM = { TWD: 'NT$', HKD: 'HK$', JPY: '¥', USD: 'US$' }
const DEC = { TWD: 0, HKD: 0, JPY: 0, USD: 2 }
const ST = { p: 'pre_order', u: 'unreleased', n: 'not_found', t: 'sales_termination' }
const STATUS = { pre_order: '預購中', unreleased: '尚未發售', not_found: '未販售', sales_termination: '已停售' }
const PLAT = { ns2: 'Switch 2', ns2e: 'NS2 Edition', ns1: 'Switch' }
const SRC = { 'JP 官方說明': '日本官網說明', 'US 官方說明': '美國商店說明', '台灣官網名稱': '台灣官網名稱' }
const LANG = { tc: '繁體中文', sc: '簡體中文', ja: '日文', en: '英文', ko: '韓文', fr: '法文', de: '德文', es: '西文', it: '義文', pt: '葡文', ru: '俄文', nl: '荷文', pl: '波蘭文', th: '泰文' }
const GENRE = {
  アクション: '動作', ロールプレイング: '角色扮演', アドベンチャー: '冒險', シミュレーション: '模擬', パズル: '益智',
  シューティング: '射擊', レース: '競速', スポーツ: '運動', パーティー: '派對', 格闘: '格鬥', テーブル: '桌遊',
  音楽: '音樂', リズム: '節奏', ストラテジー: '策略', 学習: '學習', トレーニング: '訓練', 実用: '實用',
  コミュニケーション: '交流', ホラー: '恐怖', その他: '其他',
}
// 台灣官網常把整個名稱包在《》裡，顯示時拿掉
const bare = s => s && s.replace(/^《([^《》]+)》$/, '$1')
const ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>'
const HOUR = 3600e3
const DUE = 48 * HOUR // 特價剩 48 小時內算「即將截止」
const pad = n => String(n).padStart(2, '0')
const now = new Date()
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const pref = (k, d) => { try { return localStorage.getItem('ns2p.' + k) || d } catch { return d } }
const setPref = (k, v) => { try { localStorage.setItem('ns2p.' + k, v) } catch {} }

let D = null
let G = []
const byId = new Map()
const st = {
  cur: pref('cur', 'TWD'),
  games: { q: '', f: new Set(), plat: '', sort: 'rel', region: '', n: 48 },
  deals: { q: '', f: new Set(), plat: '', sort: 'off', region: '', n: 48 },
}
const W = wishlist(onWish)

// ---------- 價格與日期 ----------
const conv = (amt, from, to = st.cur) => amt / D.fx.perUSD[from] * D.fx.perUSD[to]
const money = (amt, cur) => SYM[cur] + Number(amt).toLocaleString('en-US', { minimumFractionDigits: DEC[cur], maximumFractionDigits: DEC[cur] })
const inCur = (amt, from) => money(conv(amt, from), st.cur)
const day = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}` }
const dayTime = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}` }
const date = s => String(s).replaceAll('-', '/')
const left = ms => { const h = ms / HOUR; return h < 24 ? `剩 ${Math.max(1, Math.ceil(h))} 小時` : `剩 ${Math.ceil(h / 24)} 天` }
const eshop = (r, p) => p.nsuid && ({
  TW: `https://ec.nintendo.com/TW/zh/titles/${p.nsuid}`,
  HK: `https://ec.nintendo.com/HK/zh/titles/${p.nsuid}`,
  JP: `https://store-jp.nintendo.com/item/software/D${p.nsuid}`,
  US: p.slug ? `https://www.nintendo.com/us/store/products/${p.slug}/` : `https://ec.nintendo.com/US/en/titles/${p.nsuid}`,
}[r])

// ---------- 資料：清單檔是精簡格式，展開成畫面用的物件 ----------
function imgUrl(i) {
  if (!i) return null
  const rest = i.slice(1)
  return { c: D.img.c + rest + '?w=400&fm=jpg&q=70', u: D.img.u + rest, j: D.img.j + rest + '.jpg' }[i[0]] || null
}

function inflate(x) {
  const f = x.f || ''
  const g = {
    id: x.id, kind: x.k, release: x.r || null, img: imgUrl(x.i), alias: x.a || [], x: x.x || [],
    names: { main: x.n, hk: x.h || null, ja: x.j || null, en: x.e || null },
    tc: f.includes('t'), sc: f.includes('s'), digitalOnly: f.includes('d'), pkg: f.includes('p') ? true : f.includes('d') ? false : null,
    upgrade: f.includes('u'), demo: f.includes('v'), tbd: f.includes('b'), adult: f.includes('m'), atLow: f.includes('h'), bundle: f.includes('g'), r: {},
  }
  const t = Date.now()
  for (const [r, [cur, reg, end, s]] of Object.entries(x.p)) {
    const endMs = end * 1000
    const live = !end || endMs > t // 資料最久 6 小時前抓的；已過期的特價恢復原價
    const nowP = live ? cur : reg
    g.r[r] = {
      cur: CUR[r], now: nowP, reg, st: ST[s] || (nowP ? 'onsale' : 'unknown'),
      off: live && reg && nowP < reg ? Math.round((1 - nowP / reg) * 100) : 0,
      end: live && end ? endMs : null,
    }
  }
  g._name = bare(g.names.main)
  g._o = Object.entries(g.r).filter(([, p]) => p.now).map(([r, p]) => ({ r, ...p, twd: conv(p.now, p.cur, 'TWD') })).sort((a, b) => a.twd - b.twd)
  g._low = g._o[0] || null
  g._gap = g._o.length > 1 ? g._o[g._o.length - 1].twd - g._o[0].twd : 0
  g._max = Math.max(0, ...Object.values(g.r).map(p => p.off))
  const due = dueIn(g)
  g._due = due.ms
  g._dueR = due.r
  g._regTwd = Math.max(0, ...Object.values(g.r).filter(p => p.reg).map(p => conv(p.reg, p.cur, 'TWD')))
  return g
}

// 有特價的地區中，最快結束的是哪一區、還剩多久
function dueIn(g, region) {
  const t = Date.now()
  let best = { ms: Infinity, r: null }
  for (const [r, p] of Object.entries(g.r)) {
    if (p.off && p.end && (!region || r === region) && p.end - t < best.ms) best = { ms: p.end - t, r }
  }
  return best
}

// 搜尋用的名稱 key 第一次搜尋時才算
function keys(g) {
  if (!g._keys) {
    const names = Object.values(g.names).filter(Boolean)
    g._keys = [...names, ...names.flatMap(englishParts), ...g.alias].map(k => norm(k, D.s2t))
  }
  return g._keys
}

// 遊戲頁需要的詳細資料分成 256 個檔案，用到才載入
const shards = new Map()
async function loadDetail(g) {
  if (g._d) return
  const n = shard(g.id)
  if (!shards.has(n)) shards.set(n, fetch(`data/d/${n}.json`).then(r => r.json()).catch(() => ({})))
  const d = (await shards.get(n))[g.id] || {}
  Object.assign(g, {
    publisher: d.pub || null, relFrom: d.rf || null, langs: d.l || [], genre: d.g || [], code: d.c || null, feats: d.ft || [], note: d.no || null, hist: d.hi || {},
    catch: d.hc || null, desc: { ja: d.ja || null, en: d.en || null }, shots: d.sh || [], videos: d.yt || [], steam: d.st || null, _d: true,
  })
  for (const [r, ns] of Object.entries(d.ns || {})) if (g.r[r]) g.r[r].nsuid = ns
  if (d.us && g.r.US) g.r.US.slug = d.us
}

// ---------- 篩選與排序 ----------
const FILTERS = [
  ['sale', '特價中', g => g._max > 0],
  ['due', '即將截止', g => g._due <= DUE],
  ['tc', '有繁中', g => g.tc],
  ['ns2e', 'NS2 Edition', g => g.kind === 'ns2e'],
  ['dl', '僅數位版', g => g.digitalOnly],
  ['upg', '可升級', g => g.upgrade],
  ['fps', '60fps 以上', g => g.x.some(f => /fps/.test(f))],
  ['soon', '未發售', g => !g.release || g.release > today],
  ['atl', '史低', g => g.atLow],
]
const big = 1e12
const byOff = (a, b) => b._max - a._max || (a._low?.twd ?? big) - (b._low?.twd ?? big)
const SORTS = {
  rel: ['發售日', (a, b) => String(b.release).localeCompare(String(a.release))],
  off: ['折扣幅度', byOff],
  due: ['即將截止', (a, b) => a._due - b._due || byOff(a, b)],
  low: ['價格低到高', (a, b) => (a._low?.twd ?? big) - (b._low?.twd ?? big)],
  gap: ['跨區價差', (a, b) => b._gap - a._gap],
  name: ['名稱', (a, b) => a._name.localeCompare(b._name, 'zh-Hant')],
}
const platOk = (g, p) => !p || (p === 'ns1' ? g.kind === 'ns1' : g.kind !== 'ns1')

function results(kind) {
  const s = st[kind]
  const t = terms(s.q, D.s2t)
  const fs = FILTERS.filter(([k]) => s.f.has(k)).map(f => f[2])
  // 成人擦邊類遊戲只在搜尋名稱時出現
  let list = G.filter(g => (t.length || !g.adult) && platOk(g, s.plat) && fs.every(f => f(g)))
  if (kind === 'deals') list = list.filter(g => s.region ? g.r[s.region]?.off > 0 : g._max > 0)
  else if (s.region) list = list.filter(g => g.r[s.region]?.now)
  const sorter = SORTS[s.sort][1]
  if (!t.length) return list.sort(sorter)
  return list.map(g => [g, score(keys(g), t)]).filter(x => x[1]).sort((a, b) => b[1] - a[1] || sorter(a[0], b[0])).map(x => x[0])
}

// ---------- 元件 ----------
function cover(g) {
  if (/^https:\/\//.test(g.img || '')) return `<img class="cv" src="${esc(g.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
  return `<span class="cv ph" aria-hidden="true">${esc(Array.from(g._name)[0])}</span>`
}

function labels(g, all) {
  const t = [PLAT[g.kind]]
  if (g.bundle) t.push('組合商品')
  if (g.tc) t.push('繁中')
  if (g.digitalOnly) t.push('僅數位版')
  for (const f of g.x.filter(f => /fps|4K|HDR/.test(f)).slice(0, all ? 9 : 1)) t.push(f)
  if (all && g.upgrade) t.push('可升級')
  return esc(t.join(' · '))
}

function releaseText(g) {
  if (!g.release) return '發售日未定'
  if (g.tbd) return `${g.release.slice(0, 4)} 年`
  return date(g.release) + (g.release > today ? ' 發售' : '')
}

// 倒數的地區和卡片上顯示價格的地區不同時，標出地區
const dueBadge = (g, shown) => {
  const own = shown ? dueIn(g, shown) : { ms: Infinity }
  const d = own.ms <= DUE ? own : { ms: g._due, r: g._dueR }
  if (d.ms > DUE) return ''
  return `<span class="due">${d.r !== shown ? REG[d.r] + ' ' : ''}${left(d.ms)}</span>`
}

function card(g, region) {
  const p = region ? g._o.find(o => o.r === region) : g._low
  const off = region ? g.r[region]?.off : g._max
  return `<a class="card" href="#game-${esc(g.id)}">
    <span class="art">${cover(g)}${dueBadge(g, region || p?.r)}</span>
    <h3>${esc(g._name)}</h3>
    <p class="meta">${labels(g)}</p>
    <p class="price">${p ? `<b>${inCur(p.now, p.cur)}</b>${off ? `<em class="off">−${off}%</em>` : ''}<span class="rg">${REG[p.r]}</span>${g.atLow ? '<span class="atl">史低</span>' : ''}` : `<span class="rg">${esc(releaseText(g))}</span>`}</p>
  </a>`
}

function spot(g) {
  const top = g._o[g._o.length - 1]?.twd || 1
  return `<a class="spot" href="#game-${esc(g.id)}">
    <span class="art">${cover(g)}${dueBadge(g, g._low?.r)}</span>
    <div>
      <h3>${esc(g._name)}</h3>
      <p class="meta">${labels(g)}</p>
      <div class="mini">${g._o.map(o => `<div class="${o === g._o[0] ? 'is-low' : ''}">
        <span>${REG[o.r]}</span>
        <span class="track"><i style="width:${(o.twd / top * 100).toFixed(1)}%"></i></span>
        <span>${inCur(o.now, o.cur)}${o.off ? ` <em class="off">−${o.off}%</em>` : ''}</span>
      </div>`).join('')}</div>
    </div>
  </a>`
}

function priceRows(g) {
  const top = Math.max(...g._o.map(o => o.twd), g.steam?.p?.[0] || 0, 1)
  const go = (r, p) => { const u = eshop(r, p); return u ? `<a class="link" href="${esc(u)}" target="_blank" rel="noopener">eShop</a>` : '<span></span>' }
  return REGIONS.map(r => {
    const p = g.r[r]
    if (!p?.now) return `<div class="prow na"><span class="rn">${REG[r]}</span><span class="sub">${p ? STATUS[p.st] || '暫無價格' : '未上架'}</span>${p ? go(r, p) : ''}</div>`
    const o = g._o.find(x => x.r === r)
    const low = o === g._o[0] && g._o.length > 1
    const h = g.hist?.[r]
    const hl = h && h.length > 1 ? h.reduce((m, x) => x[1] < m[1] ? x : m) : null
    const sub = []
    if (p.cur !== st.cur) sub.push(money(p.now, p.cur))
    if (p.off) {
      const ms = p.end ? p.end - Date.now() : Infinity
      sub.push(`原價 <s>${money(p.reg, p.cur)}</s><em class="off">−${p.off}%</em>`)
      if (p.end) sub.push(`${ms <= DUE ? `<em class="due-t">${left(ms)}</em> ` : ''}特價至 ${dayTime(p.end)}`)
    }
    if (STATUS[p.st]) sub.push(STATUS[p.st])
    if (hl && p.now <= hl[1] && h.some(x => x[1] > p.now)) sub.push('<em class="due-t">目前史低</em>')
    else if (hl) sub.push(`史低 ${money(hl[1], p.cur)}（${esc(date(hl[0]))}）`)
    return `<div class="prow${low ? ' is-low' : ''}">
      <span class="rn">${REG[r]}${low ? '<em>最低</em>' : ''}</span>
      <span class="track"><i style="width:${Math.max(3, o.twd / top * 100).toFixed(1)}%"></i></span>
      <b class="amt">${inCur(p.now, p.cur)}</b>
      <span class="sub">${sub.join(' · ')}</span>
      ${go(r, p)}
    </div>`
  }).join('') + steamRow(g, top)
}

// Steam 台灣區（PC 版）價格：不同平台，放在最後一列對照
function steamRow(g, top) {
  const s = g.steam
  if (!s?.p) return ''
  const [nowP, reg, off] = s.p
  const sub = []
  if (st.cur !== 'TWD') sub.push(money(nowP, 'TWD'))
  if (off) sub.push(`原價 <s>${money(reg, 'TWD')}</s><em class="off">−${off}%</em>`)
  return `<div class="prow steam${g._low && nowP < g._low.twd ? ' is-low' : ''}">
    <span class="rn">Steam<em class="pc">台灣 · PC 版</em></span>
    <span class="track"><i style="width:${Math.max(3, nowP / top * 100).toFixed(1)}%"></i></span>
    <b class="amt">${inCur(nowP, 'TWD')}</b>
    <span class="sub">${sub.join(' · ')}</span>
    <a class="link" href="https://store.steampowered.com/app/${esc(s.a)}/" target="_blank" rel="noopener">Steam</a>
  </div>`
}

// ---------- 願望清單：降價偵測 ----------
function drops(g, it) {
  const out = []
  for (const [r, p] of Object.entries(g.r)) {
    const seen = it.seen?.[r]
    if (p.now && seen && p.now < seen) out.push({ g, r, from: seen, to: p.now, cur: p.cur, off: p.off, end: p.end })
  }
  return out
}
const hitTarget = (g, it) => it.target && g._low && g._low.twd <= it.target + 0.5
const seenNow = g => Object.fromEntries(Object.entries(g.r).filter(([, p]) => p.now).map(([r, p]) => [r, p.now]))
const allAlerts = () => Object.entries(W.all()).flatMap(([id, it]) => byId.has(id) ? drops(byId.get(id), it) : [])

// 原價回升時把「上次看到的價格」往上調，下次再特價才會重新提醒
const raised = new Set()
function raiseSeen() {
  for (const [id, it] of Object.entries(W.all())) {
    const g = byId.get(id)
    if (!g || raised.has(id)) continue
    raised.add(id)
    const seen = { ...(it.seen || {}) }
    let changed = false
    for (const [r, p] of Object.entries(g.r)) {
      if (p.now && (!seen[r] || p.now > seen[r])) { seen[r] = p.now; changed = true }
    }
    if (changed) W.put(id, { ...it, seen })
  }
}

function notify() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  let done
  try { done = new Set(JSON.parse(localStorage.getItem('ns2p.ntf') || '[]')) } catch { done = new Set() }
  for (const a of allAlerts()) {
    const k = `${a.g.id}:${a.r}:${a.to}`
    if (done.has(k)) continue
    done.add(k)
    try { new Notification(`降價：${a.g._name}`, { body: `${REG[a.r]} ${money(a.from, a.cur)} → ${money(a.to, a.cur)}${a.off ? `（−${a.off}%）` : ''}` }) } catch {}
  }
  try { localStorage.setItem('ns2p.ntf', JSON.stringify([...done].slice(-300))) } catch {}
}

function updateCount() {
  const b = $('#wcount')
  const n = D ? allAlerts().length : 0
  b.hidden = !n
  b.textContent = n
  b.setAttribute('aria-label', `${n} 款降價`)
}

let wishTimer = 0
function onWish() {
  if (!D) return
  updateCount()
  clearTimeout(wishTimer)
  wishTimer = setTimeout(() => {
    raiseSeen()
    notify()
    const r = route()
    const typing = document.activeElement?.closest('input')
    if (r.v === 'game') { const box = $('#wish'); if (box && !box.contains(typing)) box.innerHTML = wishBox(byId.get(r.id)) }
    if (r.v === 'wishlist' && !view.contains(typing)) render()
  }, 60)
}

function addWish(g) {
  W.put(g.id, { added: today, base: g._low ? Math.round(g._low.twd) : null, seen: seenNow(g), target: null })
}

const targetVal = it => it.target ? Math.round(conv(it.target, 'TWD') * 100) / 100 : ''
const setTarget = (id, v) => {
  const it = W.get(id)
  const n = parseFloat(v)
  if (it) W.put(id, { ...it, target: n > 0 ? Math.round(conv(n, st.cur, 'TWD')) : null })
}

function wishBox(g) {
  const it = W.get(g.id)
  if (!it) return '<button class="btn" id="wadd" type="button">加入願望清單</button>'
  return `<button class="btn sec" id="wdel" type="button">移出願望清單</button>
    <label class="field">目標價 ${SYM[st.cur]}<input id="wt" type="number" inputmode="decimal" min="0" step="any" value="${targetVal(it)}"></label>
    ${hitTarget(g, it) ? '<span class="hit">已達目標價</span>' : ''}`
}

// ---------- 畫面 ----------
function home() {
  const V = G.filter(g => !g.adult) // 首頁不放成人擦邊類
  const deals2 = V.filter(g => g.kind !== 'ns1' && g._max > 0 && g._low).sort((a, b) => byOff(a, b) || b._o.length - a._o.length)
  const feat = deals2.find(g => g.tc && g._o.length >= 3) || deals2[0]
  const deals1 = V.filter(g => g.kind === 'ns1' && g._max > 0 && g.tc && g._o.length >= 2 && g._regTwd >= 500).sort(byOff).slice(0, 8)
  const due = V.filter(g => g._due <= DUE && g._low)
  const dueTop = [...due].sort((a, b) => (b.tc - a.tc) || (b._o.length - a._o.length) || b._regTwd - a._regTwd).slice(0, 8)
  const recent = V.filter(g => g.kind !== 'ns1' && g.release && g.release <= today && g._low).slice(0, 8)
  const soon = V.filter(g => g.kind !== 'ns1' && g.release > today).sort((a, b) => a.release.localeCompare(b.release)).slice(0, 8)
  const count = k => V.filter(FILTERS.find(f => f[0] === k)[2]).length
  const chips = [['sale', 'deals'], ['due', 'deals'], ['tc', 'games'], ['ns2e', 'games']]
  view.innerHTML = `<div class="wrap">
  <section class="sec">
    <form class="search" id="hs" role="search">${ICON}<input id="hq" type="search" placeholder="搜尋遊戲" aria-label="搜尋遊戲" autocomplete="off"></form>
    <div class="chips">${chips.map(([k, to]) => `<a class="chip" href="#${to}" data-preset="${k}" data-to="${to}">${FILTERS.find(f => f[0] === k)[1]}<span>${count(k)}</span></a>`).join('')}</div>
  </section>
  ${dueTop.length ? `<section class="sec">
    <div class="head"><h2>即將截止</h2><a class="link" href="#deals" data-preset="due" data-to="deals">全部 ${due.length} 款</a></div>
    <div class="grid">${dueTop.map(g => card(g)).join('')}</div>
  </section>` : ''}
  ${feat ? `<section class="sec">
    <div class="head"><h2>Switch 2 折扣幅度最大</h2><a class="link" href="#deals" data-plat="ns2" data-to="deals">全部 ${deals2.length} 款</a></div>
    ${spot(feat)}
    <div class="grid">${deals2.filter(g => g !== feat).slice(0, 8).map(g => card(g)).join('')}</div>
  </section>` : ''}
  ${deals1.length ? `<section class="sec">
    <div class="head"><h2>Switch 中文遊戲特價</h2><a class="link" href="#deals" data-plat="ns1" data-to="deals">全部 Switch 特價</a></div>
    <div class="grid">${deals1.map(g => card(g)).join('')}</div>
  </section>` : ''}
  <section class="sec">
    <div class="head"><h2>Switch 2 近期上市</h2><a class="link" href="#games" data-plat="ns2" data-to="games">全部 Switch 2 遊戲</a></div>
    <div class="grid">${recent.map(g => card(g)).join('')}</div>
  </section>
  <section class="sec">
    <div class="head"><h2>Switch 2 即將發售</h2></div>
    <div class="grid">${soon.map(g => card(g)).join('')}</div>
  </section></div>`
  $('#hs').addEventListener('submit', e => {
    e.preventDefault()
    Object.assign(st.games, { q: $('#hq').value, f: new Set(), plat: '', n: 48 })
    location.hash = 'games'
  })
  for (const a of view.querySelectorAll('[data-to]')) {
    a.addEventListener('click', () => {
      const s = st[a.dataset.to]
      Object.assign(s, { q: '', f: new Set(a.dataset.preset && a.dataset.preset !== 'sale' ? [a.dataset.preset] : []), plat: a.dataset.plat || '', n: 48 })
      if (a.dataset.preset === 'due') s.sort = 'due'
    })
  }
}

function list(kind) {
  const s = st[kind]
  const deals = kind === 'deals'
  view.innerHTML = `<div class="wrap"><section class="sec">
    <div class="head"><h1>${deals ? '特價' : '全部遊戲'}</h1></div>
    <form class="tools" id="lf" role="search">
      <label class="search">${ICON}<input id="q" type="search" placeholder="搜尋遊戲" aria-label="搜尋遊戲" autocomplete="off" value="${esc(s.q)}"></label>
      <select id="plat" aria-label="平台"><option value="">全部平台</option><option value="ns2"${s.plat === 'ns2' ? ' selected' : ''}>Switch 2</option><option value="ns1"${s.plat === 'ns1' ? ' selected' : ''}>Switch</option></select>
      <select id="sort" aria-label="排序">${Object.entries(SORTS).map(([k, [l]]) => `<option value="${k}"${k === s.sort ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <select id="region" aria-label="地區"><option value="">全部地區</option>${REGIONS.map(r => `<option value="${r}"${r === s.region ? ' selected' : ''}>${REG[r]}${deals ? '特價中' : '有上架'}</option>`).join('')}</select>
    </form>
    <div class="chips">${FILTERS.filter(([k]) => !(deals && k === 'sale')).map(([k, l]) => `<button class="chip" type="button" data-f="${k}" aria-pressed="${s.f.has(k)}">${l}</button>`).join('')}</div>
    <p class="count" id="count"></p>
    <div class="grid" id="grid"></div>
    <div class="more"><button class="btn sec" id="more" type="button">載入更多</button></div>
  </section></div>`
  const fill = () => {
    const res = results(kind)
    $('#count').textContent = `${res.length} 款`
    $('#grid').innerHTML = res.slice(0, s.n).map(g => card(g, s.region || '')).join('') || '<p class="empty">找不到符合的遊戲</p>'
    $('#more').hidden = res.length <= s.n
  }
  let t = 0
  $('#q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { s.q = e.target.value; s.n = 48; fill() }, 150) })
  $('#lf').addEventListener('submit', e => e.preventDefault())
  $('#plat').addEventListener('change', e => { s.plat = e.target.value; s.n = 48; fill() })
  $('#sort').addEventListener('change', e => { s.sort = e.target.value; fill() })
  $('#region').addEventListener('change', e => { s.region = e.target.value; s.n = 48; fill() })
  for (const b of view.querySelectorAll('[data-f]')) {
    b.addEventListener('click', () => {
      const k = b.dataset.f
      s.f.has(k) ? s.f.delete(k) : s.f.add(k)
      b.setAttribute('aria-pressed', s.f.has(k))
      s.n = 48
      fill()
    })
  }
  $('#more').addEventListener('click', () => { s.n += 48; fill() })
  fill()
}

function verdict(g) {
  const sp = g.steam?.p?.[0]
  const steamTip = sp && g._low && sp < g._low.twd ? `；Steam（PC 版）更便宜，${money(conv(sp, 'TWD'), st.cur)}` : ''
  return switchVerdict(g) + steamTip
}
function switchVerdict(g) {
  const low = g._low
  if (!low) return '各區都還沒開賣'
  if (g._o.length === 1) return `只有<b>${REG[low.r]}</b>有販售`
  const tw = g._o.find(o => o.r === 'TW')
  const save = tw && low.r !== 'TW' ? tw.twd - low.twd : 0
  return `<b>${REG[low.r]}</b>最便宜${save / tw?.twd >= 0.02 ? `，比台灣省 <b>${money(conv(save, 'TWD'), st.cur)}</b>（${Math.round(save / tw.twd * 100)}%）` : ''}`
}

// 同一款遊戲的 Switch 版與 NS2 Edition 互相連結
function sibling(g) {
  const core = g.id.slice(1)
  if (g.kind === 'ns1' && byId.has('e' + core)) return `<a class="link" href="#game-e${esc(core)}">另有 Nintendo Switch 2 Edition</a>`
  if (g.kind === 'ns2e' && byId.has('s' + core)) return `<a class="link" href="#game-s${esc(core)}">Switch 版</a>`
  return ''
}

async function game(g) {
  if (!g) { view.innerHTML = '<div class="wrap"><div class="empty"><p>找不到這款遊戲</p><a class="btn sec" href="#games">全部遊戲</a></div></div>'; return }
  if (!g._d) {
    view.innerHTML = '<div class="wrap"><p class="muted" style="padding-top:40px">載入中</p></div>'
    await loadDetail(g)
    if (route().id !== g.id) return
  }
  const alt = [g.names.ja, g.names.en, bare(g.names.hk)].filter(x => x && x !== g._name)
  const langs = g.langs.map(l => LANG[l]).filter(Boolean)
  const genre = [...new Set(g.genre.map(x => GENRE[x]).filter(Boolean))]
  const nsuids = REGIONS.filter(r => g.r[r]?.nsuid).map(r => `${REG[r]} ${esc(g.r[r].nsuid)}`)
  const sib = sibling(g)
  view.innerHTML = `<div class="wrap">
  <section class="gh">
    <span class="art">${cover(g)}</span>
    <div>
      <h1>${esc(g._name)}</h1>
      ${alt.length ? `<p class="alt">${alt.map(esc).join('<br>')}</p>` : ''}
      <p class="meta">${labels(g, true)}</p>
      <p class="meta">${[esc(g.publisher || ''), esc(releaseText(g))].filter(Boolean).join(' · ')}</p>
      ${rating(g)}
      <div class="acts" id="wish">${wishBox(g)}</div>
    </div>
  </section>
  <section class="sec">
    <div class="head"><h2>各區價格</h2><span class="muted small">${esc(dayTime(D.generatedAt))} 更新 · 1 USD = ${D.fx.perUSD.TWD.toFixed(2)} TWD</span></div>
    <p class="verdict">${verdict(g)}</p>
    <div class="rows">${priceRows(g)}</div>
  </section>
  ${histSection(g)}
  ${gallery(g)}
  ${about(g)}
  <section class="sec"><div class="cols">
    <div>
      <div class="head"><h2>版本</h2></div>
      <dl class="dl">
        <dt>平台</dt><dd>${g.kind === 'ns2e' ? 'Nintendo Switch 2 Edition' : g.kind === 'ns1' ? 'Nintendo Switch' : 'Nintendo Switch 2'}${sib ? `<br>${sib}` : ''}</dd>
        ${g.pkg !== null ? `<dt>形式</dt><dd>${g.pkg ? '盒裝、下載版' : '僅下載版，無盒裝'}</dd>` : ''}
        ${g.upgrade ? '<dt>升級</dt><dd>可從 Switch 版付費升級</dd>' : ''}
        ${g.demo ? '<dt>體驗版</dt><dd>有</dd>' : ''}
        ${g.feats.length ? `<dt>強化</dt><dd>${g.feats.map(f => `<span class="feat"><b>${esc(f.f)}</b><q>${esc(f.q)}</q><cite>${esc(SRC[f.src] || f.src)}</cite></span>`).join('')}</dd>` : ''}
        ${g.note ? `<dt>備註</dt><dd>${esc(g.note)}</dd>` : ''}
      </dl>
    </div>
    <div>
      <div class="head"><h2>遊戲資訊</h2></div>
      <dl class="dl">
        <dt>中文</dt><dd>${g.tc ? '繁體中文' : g.sc ? '僅簡體中文' : '不支援'}</dd>
        ${langs.length ? `<dt>語言</dt><dd>${esc(langs.join('、'))}</dd>` : ''}
        <dt>發售日</dt><dd>${esc(releaseText(g))}${g.relFrom ? `<span class="muted small">（${REG[g.relFrom]}）</span>` : ''}</dd>
        ${g.publisher ? `<dt>發行商</dt><dd>${esc(g.publisher)}</dd>` : ''}
        ${genre.length ? `<dt>類型</dt><dd>${esc(genre.join('、'))}</dd>` : ''}
        ${g.code ? `<dt>遊戲代碼</dt><dd>${esc(g.code)}</dd>` : ''}
        ${nsuids.length ? `<dt>nsuid</dt><dd class="small">${nsuids.join('<br>')}</dd>` : ''}
      </dl>
    </div>
  </div></section></div>`
  bindWish(g)
  bindGallery()
  bindAbout(g)
  bindHist(g)
}

// ---------- 歷史價格：價格有變動才記一筆，畫成階梯線（價格維持到下一次變動） ----------
const HR = { r: null, days: 90 }
function histSection(g) {
  const regs = REGIONS.filter(r => g.hist?.[r]?.length && g.r[r])
  if (!regs.length) return ''
  HR.r = regs.includes(g._low?.r) ? g._low.r : regs[0]
  const first = Math.min(...regs.map(r => Date.parse(g.hist[r][0][0])))
  return `<section class="sec">
    <div class="head"><h2>歷史價格</h2>
      <div class="seg" id="hdays">${[[30, '30 天'], [90, '90 天'], [0, '全部']].map(([d, l]) => `<button class="chip" type="button" data-days="${d}" aria-pressed="${d === HR.days}">${l}</button>`).join('')}</div>
    </div>
    <div class="chips" id="hreg">${regs.map(r => `<button class="chip" type="button" data-reg="${r}" aria-pressed="${r === HR.r}">${REG[r]}</button>`).join('')}</div>
    <div class="hstats" id="hstats"></div>
    <div class="chart"><svg id="hsvg" role="img" aria-label="歷史價格走勢"></svg><div class="tip" id="htip" hidden></div></div>
    <p class="muted small">${esc(date(new Date(first).toISOString().slice(0, 10)))} 起開始紀錄，每 6 小時更新；換算用目前匯率</p>
  </section>`
}

function histSeries(g) {
  const p = g.r[HR.r]
  const pts = g.hist[HR.r].map(([d, v]) => [Date.parse(d + 'T00:00:00'), v])
  const end = Date.now()
  if (p.now && p.now !== pts[pts.length - 1][1]) pts.push([end - 1, p.now]) // 特價過期等網頁端的變化
  return { pts, end, cur: p.cur, now: p.now }
}

function drawHist(g) {
  const svg = $('#hsvg')
  if (!svg) return
  const { pts, end, cur, now: nowP } = histSeries(g)
  const vals = pts.map(x => x[1])
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const loDate = g.hist[HR.r].find(x => x[1] === lo)?.[0] || today
  const isLow = nowP <= lo && hi > lo
  $('#hstats').innerHTML = [
    ['目前', nowP, isLow ? '目前史低' : ''],
    ['史低', lo, date(loDate)],
    ['高峰', hi, ''],
  ].map(([k, v, note], i) => `<div class="${i === 1 ? 'lo' : ''}${i === 0 && isLow ? ' lo' : ''}"><span>${k}</span><b>${inCur(v, cur)}</b><small>${cur !== st.cur ? money(v, cur) + ' ' : ''}${esc(note)}</small></div>`).join('')

  const W = svg.clientWidth || 600, H = 240, L = 64, R = 12, T = 14, B = 28
  const start = HR.days ? end - HR.days * 864e5 : Math.min(pts[0][0], end - 7 * 864e5)
  const prior = pts.filter(x => x[0] <= start).pop()
  const s = [...(prior ? [[start, prior[1]]] : []), ...pts.filter(x => x[0] > start)]
  if (!s.length) s.push([start, pts[0][1]])
  s.push([end, s[s.length - 1][1]])
  const vs = s.map(x => conv(x[1], cur))
  let ymin = Math.min(...vs, conv(lo, cur)), ymax = Math.max(...vs)
  if (ymax - ymin < ymax * 0.1) { ymin -= ymax * 0.1; ymax += ymax * 0.05 }
  const x = t => L + (t - Math.max(start, s[0][0])) / (end - Math.max(start, s[0][0]) || 1) * (W - L - R)
  const y = v => T + (1 - (v - ymin) / (ymax - ymin || 1)) * (H - T - B)
  let d = `M${x(s[0][0]).toFixed(1)},${y(vs[0]).toFixed(1)}`
  for (let i = 1; i < s.length; i++) d += `H${x(s[i][0]).toFixed(1)}V${y(vs[i]).toFixed(1)}`
  const yt = [0, 1, 2, 3].map(i => ymin + (ymax - ymin) * i / 3)
  // 橫軸刻度放在每天午夜，依天數拉開間隔，避免同一天重複出現
  const t0 = s[0][0]
  const step = Math.max(1, Math.ceil((end - t0) / 864e5 / 5))
  const first = new Date(t0)
  first.setHours(0, 0, 0, 0)
  if (first.getTime() < t0) first.setDate(first.getDate() + 1)
  const xt = []
  for (const d = first; d.getTime() <= end; d.setDate(d.getDate() + step)) xt.push(d.getTime())
  if (!xt.length) xt.push(t0)
  const short = v => SYM[st.cur] + Math.round(v).toLocaleString('en-US')
  const ylo = y(conv(lo, cur))
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`)
  svg.setAttribute('height', H)
  svg.innerHTML = `
    ${yt.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="yl" x="${L - 8}" y="${(y(v) + 4).toFixed(1)}">${short(v)}</text>`).join('')}
    ${xt.map(t => `<text class="xl" x="${x(t).toFixed(1)}" y="${H - 8}">${day(t)}</text>`).join('')}
    <line class="lowline" x1="${L}" x2="${W - R}" y1="${ylo.toFixed(1)}" y2="${ylo.toFixed(1)}"/>
    <text class="lowtxt" x="${L + 6}" y="${(ylo - 6).toFixed(1)}">史低 ${short(conv(lo, cur))}</text>
    <path class="line" d="${d}"/>
    ${s.slice(0, -1).map((p, i) => `<circle class="${p[1] === lo ? 'dot low' : 'dot'}" cx="${x(p[0]).toFixed(1)}" cy="${y(vs[i]).toFixed(1)}" r="3.5"/>`).join('')}
    <line class="guide" id="hguide" y1="${T}" y2="${H - B}" x1="-10" x2="-10"/>`
  svg.onpointermove = e => {
    const r = svg.getBoundingClientRect()
    const px = (e.clientX - r.left) / r.width * W
    if (px < L || px > W - R) return hideTip()
    const t = Math.max(start, s[0][0]) + (px - L) / (W - L - R) * (end - Math.max(start, s[0][0]))
    const v = (s.filter(p => p[0] <= t).pop() || s[0])[1]
    const tip = $('#htip')
    $('#hguide').setAttribute('x1', px); $('#hguide').setAttribute('x2', px)
    tip.hidden = false
    tip.textContent = `${day(t)}　${inCur(v, cur)}`
    tip.style.left = `${Math.min(r.width - 120, Math.max(0, px / W * r.width - 60))}px`
  }
  const hideTip = () => { $('#htip').hidden = true; $('#hguide')?.setAttribute('x1', -10); $('#hguide')?.setAttribute('x2', -10) }
  svg.onpointerleave = hideTip
}

let histObserver = null
function bindHist(g) {
  if (!$('#hsvg')) return
  for (const b of view.querySelectorAll('[data-days]')) b.addEventListener('click', () => {
    HR.days = Number(b.dataset.days)
    for (const x of view.querySelectorAll('[data-days]')) x.setAttribute('aria-pressed', x === b)
    drawHist(g)
  })
  for (const b of view.querySelectorAll('[data-reg]')) b.addEventListener('click', () => {
    HR.r = b.dataset.reg
    for (const x of view.querySelectorAll('[data-reg]')) x.setAttribute('aria-pressed', x === b)
    drawHist(g)
  })
  histObserver?.disconnect()
  histObserver = new ResizeObserver(() => drawHist(g))
  histObserver.observe($('#hsvg'))
}

// 評價：任天堂 eShop 沒有公開玩家評分，這裡用同名 PC 版在 Steam 上的資料
function rating(g) {
  const s = g.steam
  if (!s || (!s.m && !s.r)) return ''
  return `<div class="rates">
    ${s.m ? `<span class="score">${esc(s.m)}</span><span>Metacritic<small>媒體評分（PC 版）</small></span>` : ''}
    ${s.r ? `<span><b>${Number(s.r).toLocaleString('en-US')}</b><small>Steam 玩家推薦</small></span>` : ''}
    <a class="link small" href="https://store.steampowered.com/app/${esc(s.a)}/" target="_blank" rel="noopener">Steam 頁面</a>
  </div>`
}

function gallery(g) {
  const vids = g.videos.map(id => `<button class="shot" type="button" data-yt="${esc(id)}" aria-label="播放影片"><img src="https://i.ytimg.com/vi/${esc(id)}/hqdefault.jpg" alt="" loading="lazy"><span class="play" aria-hidden="true"></span></button>`)
  const shots = g.shots.map(h => `<a class="shot" href="${esc(D.img.j + h)}.jpg" target="_blank" rel="noopener"><img src="${esc(D.img.j + h)}.jpg" alt="" loading="lazy"></a>`)
  if (!vids.length && !shots.length) return ''
  return `<section class="sec">
    <div class="head"><h2>影片與圖片</h2><div class="gal-nav"><button class="btn sec" type="button" data-dir="-1" aria-label="上一張">‹</button><button class="btn sec" type="button" data-dir="1" aria-label="下一張">›</button></div></div>
    <div class="strip" id="strip" tabindex="0">${[...vids, ...shots].join('')}</div>
  </section>`
}

function bindGallery() {
  const strip = $('#strip')
  if (!strip) return
  const go = dir => strip.scrollBy({ left: dir * strip.clientWidth * 0.85, behavior: 'smooth' })
  for (const b of view.querySelectorAll('[data-dir]')) b.addEventListener('click', () => go(Number(b.dataset.dir)))
  strip.addEventListener('keydown', e => { if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1) })
  strip.addEventListener('click', e => {
    const b = e.target.closest('[data-yt]')
    if (!b) return
    const f = document.createElement('iframe')
    f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(b.dataset.yt)}?autoplay=1&rel=0`
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
    f.allowFullscreen = true
    f.title = '遊戲影片'
    b.replaceChildren(f)
    b.removeAttribute('data-yt')
  })
}

const ABOUT = { ja: ['日文', '日本官網說明'], en: ['English', '美國商店說明'] }
function about(g) {
  const langs = Object.keys(ABOUT).filter(k => g.desc[k])
  if (!langs.length) return ''
  return `<section class="sec">
    <div class="head"><h2>介紹</h2>${langs.length > 1 ? `<div class="seg">${langs.map((k, i) => `<button class="chip" type="button" data-lang="${k}" aria-pressed="${!i}">${ABOUT[k][0]}</button>`).join('')}</div>` : ''}</div>
    <div class="about" id="about">${aboutText(g, langs[0])}</div>
  </section>`
}
const aboutText = (g, k) => `${k === 'ja' && g.catch ? `<p class="catch">${esc(g.catch)}</p>` : ''}<p class="desc">${esc(g.desc[k])}</p><p class="muted small">${ABOUT[k][1]}</p>`
function bindAbout(g) {
  for (const b of view.querySelectorAll('[data-lang]')) {
    b.addEventListener('click', () => {
      for (const x of view.querySelectorAll('[data-lang]')) x.setAttribute('aria-pressed', x === b)
      $('#about').innerHTML = aboutText(g, b.dataset.lang)
    })
  }
}

function bindWish(g) {
  const box = $('#wish')
  box.addEventListener('click', e => {
    const id = e.target.id
    if (id !== 'wadd' && id !== 'wdel') return
    id === 'wadd' ? addWish(g) : W.remove(g.id)
    box.innerHTML = wishBox(g)
    $(id === 'wadd' ? '#wdel' : '#wadd')?.focus()
  })
  box.addEventListener('change', e => { if (e.target.id === 'wt') setTarget(g.id, e.target.value) })
}

function wishPage() {
  const items = Object.entries(W.all()).map(([id, it]) => ({ id, it, g: byId.get(id) })).filter(x => x.g)
    .sort((a, b) => String(b.it.added).localeCompare(String(a.it.added)))
  const alerts = allAlerts()
  const perm = 'Notification' in window ? Notification.permission : 'none'
  view.innerHTML = `<div class="wrap"><section class="sec">
    <div class="head"><h1>願望清單</h1>
      ${perm === 'default' ? '<button class="btn sec" id="perm" type="button">開啟降價通知</button>' : perm === 'granted' ? '<span class="muted small">降價通知已開啟</span>' : ''}
    </div>
    <p class="muted small" id="permmsg" role="status"></p>
    ${alerts.length ? `<div class="alerts">
      ${alerts.map(a => `<div class="alert"><em class="off">降價</em><a class="link" href="#game-${esc(a.g.id)}">${esc(a.g._name)}</a><span>${REG[a.r]} ${money(a.from, a.cur)} → <b>${money(a.to, a.cur)}</b></span>${a.off ? `<span class="muted small">−${a.off}%${a.end ? ` · 特價至 ${day(a.end)}` : ''}</span>` : ''}${a.end && a.end - Date.now() <= DUE ? `<em class="due-t">${left(a.end - Date.now())}</em>` : ''}</div>`).join('')}
      <button class="btn sec" id="ack" type="button">全部標為已讀</button>
    </div>` : ''}
    ${items.length ? `<div class="wl">${items.map(({ id, it, g }) => {
      const low = g._low
      const change = low && it.base ? low.twd - it.base : 0
      return `<div class="wi" data-id="${esc(id)}">
        <a class="art" href="#game-${esc(id)}">${cover(g)}${dueBadge(g, g._low?.r)}</a>
        <div>
          <h3><a class="link" href="#game-${esc(id)}">${esc(g._name)}</a></h3>
          <p class="price">${low ? `<b>${inCur(low.now, low.cur)}</b>${g._max ? `<em class="off">−${g._max}%</em>` : ''}<span class="rg">${REG[low.r]}</span>` : '<span class="rg">尚無價格</span>'}${hitTarget(g, it) ? '<span class="hit">已達目標價</span>' : ''}</p>
          ${Math.abs(change) >= 1 ? `<p class="meta">比加入時${change < 0 ? '便宜' : '貴'} ${money(Math.abs(conv(change, 'TWD')), st.cur)}</p>` : ''}
        </div>
        <div class="ctl">
          <label class="field">目標價 ${SYM[st.cur]}<input type="number" inputmode="decimal" min="0" step="any" value="${targetVal(it)}" aria-label="${esc(g._name)} 目標價"></label>
          <button class="txt" type="button" data-del="${esc(id)}">移除</button>
        </div>
      </div>`
    }).join('')}</div>` : '<div class="empty"><p>願望清單是空的</p><a class="btn" href="#deals">看特價遊戲</a></div>'}
  </section></div>`
  $('#ack')?.addEventListener('click', () => {
    for (const { id, it, g } of items) if (drops(g, it).length) W.put(id, { ...it, seen: seenNow(g) })
  })
  $('#perm')?.addEventListener('click', async () => {
    const msg = $('#permmsg')
    try {
      const p = await Notification.requestPermission()
      msg.textContent = p === 'granted' ? '降價通知已開啟' : '瀏覽器未允許通知'
      if (p === 'granted') { $('#perm').remove(); notify() }
    } catch { msg.textContent = '這裡無法使用瀏覽器通知' }
  })
  const wl = view.querySelector('.wl')
  wl?.addEventListener('click', e => { const id = e.target.dataset?.del; if (id) W.remove(id) })
  wl?.addEventListener('change', e => {
    const row = e.target.closest('.wi')
    if (row && e.target.tagName === 'INPUT') setTarget(row.dataset.id, e.target.value)
  })
}

// ---------- 路由 ----------
function route() {
  const h = decodeURIComponent(location.hash.slice(1))
  if (h.startsWith('game-')) return { v: 'game', id: h.slice(5) }
  return { v: ['games', 'deals', 'wishlist'].includes(h) ? h : 'home' }
}

function render() {
  const r = route()
  for (const a of document.querySelectorAll('#nav a')) a.toggleAttribute('aria-current', a.dataset.v === r.v)
  if (r.v === 'home') home()
  else if (r.v === 'game') return game(byId.get(r.id))
  else if (r.v === 'wishlist') wishPage()
  else list(r.v)
}

async function getJSON(url, onBytes) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url} ${res.status}`)
  if (!res.body || !onBytes) return res.json()
  const reader = res.body.getReader()
  const parts = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    n += value.length
    onBytes(n)
  }
  const all = new Uint8Array(n)
  let o = 0
  for (const p of parts) { all.set(p, o); o += p.length }
  return JSON.parse(new TextDecoder().decode(all))
}

async function start() {
  const cur = $('#cur')
  cur.value = st.cur
  cur.addEventListener('change', () => { st.cur = cur.value; setPref('cur', st.cur); render() })
  try {
    D = await getJSON('data/games.json', n => { const el = $('#loading'); if (el) el.textContent = `載入中 ${(n / 1024).toFixed(0)} KB` })
  } catch (e) {
    view.innerHTML = `<div class="wrap"><div class="empty"><p>資料載入失敗：${esc(e.message)}</p></div></div>`
    return
  }
  G = D.games.map(inflate)
  for (const g of G) byId.set(g.id, g)
  const fx = D.fx.perUSD
  $('#src').innerHTML = `${esc(dayTime(D.generatedAt))} 更新 · 匯率 1 USD = ${fx.TWD.toFixed(2)} TWD = ${fx.HKD.toFixed(2)} HKD = ${fx.JPY.toFixed(1)} JPY（<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">ExchangeRate-API</a>）· 遊戲資料來自任天堂台灣、香港、日本、美國官網與 eShop`
  document.addEventListener('error', e => {
    const img = e.target
    if (img.tagName === 'IMG' && img.classList.contains('cv')) img.replaceWith(Object.assign(document.createElement('span'), { className: 'cv ph' }))
  }, true)
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0) })
  await render()
  view.firstElementChild?.classList.add('enter')
  onWish()
}
start()
