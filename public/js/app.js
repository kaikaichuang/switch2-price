import { norm, terms, score, englishParts } from './text.js'
import { wishlist } from './store.js'

const $ = (s, el = document) => el.querySelector(s)
const view = $('#view')
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const REGIONS = ['TW', 'HK', 'JP', 'US']
const REG = { TW: '台灣', HK: '香港', JP: '日本', US: '美國' }
const SYM = { TWD: 'NT$', HKD: 'HK$', JPY: '¥', USD: 'US$' }
const DEC = { TWD: 0, HKD: 0, JPY: 0, USD: 2 }
const STATUS = { pre_order: '預購中', unreleased: '尚未發售', not_found: '未販售', sales_termination: '已停售' }
const SRC = { 'JP 官方說明': '日本官網說明', 'US 官方說明': '美國商店說明', '台灣官網名稱': '台灣官網名稱' }
const LANG = {
  'Traditional Chinese': '繁體中文', zh_TW: '繁體中文', 'Simplified Chinese': '簡體中文', zh_CN: '簡體中文', Japanese: '日文', ja: '日文',
  English: '英文', 'American English': '英文', 'British English': '英文', en: '英文', en_US: '英文', Korean: '韓文', ko: '韓文',
  French: '法文', fr: '法文', 'Canadian French': '法文', fr_US: '法文', German: '德文', de: '德文',
  Spanish: '西文', es: '西文', 'Latin American Spanish': '西文', es_US: '西文', Italian: '義文', it: '義文',
  Portuguese: '葡文', pt: '葡文', 'Brazilian Portuguese': '葡文', pt_US: '葡文', Russian: '俄文', ru: '俄文',
  Dutch: '荷文', nl: '荷文', Polish: '波蘭文', pl: '波蘭文', Thai: '泰文',
}
const LANG_ORDER = ['繁體中文', '簡體中文', '日文', '英文', '韓文']
const langRank = l => { const i = LANG_ORDER.indexOf(l); return i < 0 ? 99 : i }
// 台灣官網常把整個名稱包在《》裡，顯示時拿掉
const bare = s => s && s.replace(/^《([^《》]+)》$/, '$1')
const GENRE = {
  アクション: '動作', ロールプレイング: '角色扮演', アドベンチャー: '冒險', シミュレーション: '模擬', パズル: '益智',
  シューティング: '射擊', レース: '競速', スポーツ: '運動', パーティー: '派對', 格闘: '格鬥', テーブル: '桌遊',
  音楽: '音樂', リズム: '節奏', ストラテジー: '策略', 学習: '學習', トレーニング: '訓練', 実用: '實用',
  コミュニケーション: '交流', ホラー: '恐怖', その他: '其他',
}
const ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>'
const pad = n => String(n).padStart(2, '0')
const now = new Date()
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const pref = (k, d) => { try { return localStorage.getItem('ns2p.' + k) || d } catch { return d } }
const setPref = (k, v) => { try { localStorage.setItem('ns2p.' + k, v) } catch {} }

let D = null
let G = []
const byId = new Map()
let HIST = null
const st = {
  cur: pref('cur', 'TWD'),
  games: { q: '', f: new Set(), sort: 'rel', region: '', n: 48 },
  deals: { q: '', f: new Set(), sort: 'off', region: '', n: 48 },
}
const W = wishlist(onWish)

// ---------- 價格與日期 ----------
const conv = (amt, from, to = st.cur) => amt / D.fx.perUSD[from] * D.fx.perUSD[to]
const money = (amt, cur) => SYM[cur] + Number(amt).toLocaleString('en-US', { minimumFractionDigits: DEC[cur], maximumFractionDigits: DEC[cur] })
const inCur = (amt, from) => money(conv(amt, from), st.cur)
const day = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}` }
const date = s => String(s).replaceAll('-', '/')
const stamp = iso => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}` }
const eshop = (r, p) => ({
  TW: `https://ec.nintendo.com/TW/zh/titles/${p.nsuid}`,
  HK: `https://ec.nintendo.com/HK/zh/titles/${p.nsuid}`,
  JP: `https://store-jp.nintendo.com/item/software/D${p.nsuid}`,
  US: p.slug ? `https://www.nintendo.com/us/store/products/${p.slug}/` : `https://ec.nintendo.com/US/en/titles/${p.nsuid}`,
}[r])

function prep(g) {
  g._name = bare(g.names.tw || g.names.hk || g.names.en || g.names.ja || g.id)
  g._o = Object.entries(g.r)
    .filter(([, p]) => p.now && D.fx.perUSD[p.cur])
    .map(([r, p]) => ({ r, ...p, twd: conv(p.now, p.cur, 'TWD') }))
    .sort((a, b) => a.twd - b.twd)
  g._low = g._o[0] || null
  g._gap = g._o.length > 1 ? g._o[g._o.length - 1].twd - g._o[0].twd : 0
  g._max = Math.max(0, ...Object.values(g.r).map(p => p.off || 0))
  g._fps = g.feats.some(f => /fps/.test(f.f))
  const names = Object.values(g.names).filter(Boolean)
  g._keys = [...names, ...names.flatMap(englishParts), g.kana, g.code, ...g.alias].filter(Boolean).map(k => norm(k, D.s2t))
}

// ---------- 篩選與排序 ----------
const FILTERS = [
  ['sale', '特價中', g => g._max > 0],
  ['tc', '有繁中', g => g.tc],
  ['ns2e', 'NS2 Edition', g => g.kind === 'ns2e'],
  ['dl', '僅數位版', g => g.digitalOnly],
  ['upg', '可升級', g => g.upgrade],
  ['fps', '60fps 以上', g => g._fps],
  ['soon', '未發售', g => !g.release || g.release > today],
]
const big = 1e12
const SORTS = {
  rel: ['發售日', (a, b) => String(b.release).localeCompare(String(a.release))],
  low: ['價格低到高', (a, b) => (a._low?.twd ?? big) - (b._low?.twd ?? big)],
  off: ['折扣幅度', (a, b) => b._max - a._max || (a._low?.twd ?? big) - (b._low?.twd ?? big)],
  gap: ['跨區價差', (a, b) => b._gap - a._gap],
  name: ['名稱', (a, b) => a._name.localeCompare(b._name, 'zh-Hant')],
}

function results(kind) {
  const s = st[kind]
  const t = terms(s.q, D.s2t)
  const fs = FILTERS.filter(([k]) => s.f.has(k)).map(f => f[2])
  let list = G.filter(g => fs.every(f => f(g)))
  if (kind === 'deals') list = list.filter(g => s.region ? g.r[s.region]?.off > 0 : g._max > 0)
  else if (s.region) list = list.filter(g => g.r[s.region]?.now)
  const sorter = SORTS[s.sort][1]
  if (!t.length) return list.sort(sorter)
  return list.map(g => [g, score(g._keys, t)]).filter(x => x[1]).sort((a, b) => b[1] - a[1] || sorter(a[0], b[0])).map(x => x[0])
}

// ---------- 元件 ----------
function cover(g) {
  if (/^https:\/\//.test(g.img || '')) return `<img class="cv" src="${esc(g.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
  return `<span class="cv ph" aria-hidden="true">${esc(Array.from(g._name)[0])}</span>`
}

function labels(g, all) {
  const t = []
  if (g.tc) t.push('繁中')
  if (g.kind === 'ns2e') t.push('NS2 Edition')
  if (g.digitalOnly) t.push('僅數位版')
  for (const f of g.feats.filter(f => /fps|4K|HDR/.test(f.f)).slice(0, all ? 9 : 1)) t.push(f.f)
  if (all && g.upgrade) t.push('可升級')
  return esc(t.join(' · '))
}

function releaseText(g) {
  if (!g.release) return '發售日未定'
  if (g.tbd) return `${g.release.slice(0, 4)} 年`
  return date(g.release) + (g.release > today ? ' 發售' : '')
}

function card(g, region) {
  const p = region ? g._o.find(o => o.r === region) : g._low
  const off = region ? g.r[region]?.off : g._max
  const l = labels(g)
  return `<a class="card" href="#game-${esc(g.id)}">
    <span class="art">${cover(g)}</span>
    <h3>${esc(g._name)}</h3>
    ${l ? `<p class="meta">${l}</p>` : ''}
    <p class="price">${p ? `<b>${inCur(p.now, p.cur)}</b>${off ? `<em class="off">−${off}%</em>` : ''}<span class="rg">${REG[p.r]}</span>` : `<span class="rg">${esc(releaseText(g))}</span>`}</p>
  </a>`
}

function spot(g) {
  const top = g._o[g._o.length - 1]?.twd || 1
  return `<a class="spot" href="#game-${esc(g.id)}">
    <span class="art">${cover(g)}</span>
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
  const top = Math.max(...g._o.map(o => o.twd), 1)
  return REGIONS.map(r => {
    const p = g.r[r]
    if (!p?.now) {
      return `<div class="prow na"><span class="rn">${REG[r]}</span><span class="sub">${p ? STATUS[p.st] || '暫無價格' : '未上架'}</span>${p ? `<a class="link" href="${esc(eshop(r, p))}" target="_blank" rel="noopener">eShop</a>` : ''}</div>`
    }
    const o = g._o.find(x => x.r === r)
    const low = o === g._o[0] && g._o.length > 1
    const h = HIST?.[g.id]?.[r]
    const hl = h && h.length > 1 ? h.reduce((m, x) => x[1] < m[1] ? x : m) : null
    const sub = []
    if (p.cur !== st.cur) sub.push(money(p.now, p.cur))
    if (p.off) sub.push(`原價 <s>${money(p.reg, p.cur)}</s><em class="off">−${p.off}%</em>`, `特價至 ${day(p.end)}`)
    if (STATUS[p.st]) sub.push(STATUS[p.st])
    if (hl) sub.push(`史低 ${money(hl[1], p.cur)}（${esc(date(hl[0]))}）`)
    return `<div class="prow${low ? ' is-low' : ''}">
      <span class="rn">${REG[r]}${low ? '<em>最低</em>' : ''}</span>
      <span class="track"><i style="width:${Math.max(3, o.twd / top * 100).toFixed(1)}%"></i></span>
      <b class="amt">${inCur(p.now, p.cur)}</b>
      <span class="sub">${sub.join(' · ')}</span>
      <a class="link" href="${esc(eshop(r, p))}" target="_blank" rel="noopener">eShop</a>
    </div>`
  }).join('')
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
  const deals = G.filter(g => g._max > 0 && g._low).sort((a, b) => b._max - a._max || b._o.length - a._o.length)
  const feat = deals.find(g => g.tc && g._o.length >= 3) || deals[0]
  const rest = deals.filter(g => g !== feat).slice(0, 8)
  const recent = G.filter(g => g.release && g.release <= today && g._low).slice(0, 8)
  const soon = G.filter(g => g.release > today).sort((a, b) => a.release.localeCompare(b.release)).slice(0, 8)
  const count = k => G.filter(FILTERS.find(f => f[0] === k)[2]).length
  view.innerHTML = `<div class="wrap">
  <section class="sec">
    <form class="search" id="hs" role="search">${ICON}<input id="hq" type="search" placeholder="搜尋遊戲" aria-label="搜尋遊戲" autocomplete="off"></form>
    <div class="chips">${['sale', 'tc', 'ns2e', 'dl'].map(k => `<a class="chip" href="#games" data-preset="${k}">${FILTERS.find(f => f[0] === k)[1]}<span>${count(k)}</span></a>`).join('')}</div>
  </section>
  ${feat ? `<section class="sec">
    <div class="head"><h2>折扣幅度最大</h2><a class="link" href="#deals">全部 ${deals.length} 款特價</a></div>
    ${spot(feat)}
    <div class="grid">${rest.map(g => card(g)).join('')}</div>
  </section>` : ''}
  <section class="sec">
    <div class="head"><h2>近期上市</h2><a class="link" href="#games">全部遊戲</a></div>
    <div class="grid">${recent.map(g => card(g)).join('')}</div>
  </section>
  <section class="sec">
    <div class="head"><h2>即將發售</h2></div>
    <div class="grid">${soon.map(g => card(g)).join('')}</div>
  </section></div>`
  $('#hs').addEventListener('submit', e => {
    e.preventDefault()
    Object.assign(st.games, { q: $('#hq').value, f: new Set(), n: 48 })
    location.hash = 'games'
  })
  for (const a of view.querySelectorAll('[data-preset]')) {
    a.addEventListener('click', () => Object.assign(st.games, { q: '', f: new Set([a.dataset.preset]), n: 48 }))
  }
}

function list(kind) {
  const s = st[kind]
  const deals = kind === 'deals'
  view.innerHTML = `<div class="wrap"><section class="sec">
    <div class="head"><h1>${deals ? '特價' : '全部遊戲'}</h1></div>
    <form class="tools" id="lf" role="search">
      <label class="search">${ICON}<input id="q" type="search" placeholder="搜尋遊戲" aria-label="搜尋遊戲" autocomplete="off" value="${esc(s.q)}"></label>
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
  $('#q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { s.q = e.target.value; s.n = 48; fill() }, 120) })
  $('#lf').addEventListener('submit', e => e.preventDefault())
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
  const low = g._low
  if (!low) return '各區都還沒開賣'
  if (g._o.length === 1) return `只有<b>${REG[low.r]}</b>有販售`
  const tw = g._o.find(o => o.r === 'TW')
  const save = tw && low.r !== 'TW' ? tw.twd - low.twd : 0
  return `<b>${REG[low.r]}</b>最便宜${save / tw?.twd >= 0.02 ? `，比台灣省 <b>${money(conv(save, 'TWD'), st.cur)}</b>（${Math.round(save / tw.twd * 100)}%）` : ''}`
}

function game(g) {
  if (!g) { view.innerHTML = '<div class="wrap"><div class="empty"><p>找不到這款遊戲</p><a class="btn sec" href="#games">全部遊戲</a></div></div>'; return }
  const alt = [g.names.ja, g.names.en, g.names.hk !== g.names.tw ? bare(g.names.hk) : null].filter(x => x && x !== g._name)
  const langs = [...new Set(g.langs.map(l => LANG[l]).filter(Boolean))].sort((a, b) => langRank(a) - langRank(b))
  const genre = [...new Set(g.genre.map(x => GENRE[x]).filter(Boolean))]
  const nsuids = REGIONS.filter(r => g.r[r]).map(r => `${REG[r]} ${esc(g.r[r].nsuid)}`)
  view.innerHTML = `<div class="wrap">
  <section class="gh">
    <span class="art">${cover(g)}</span>
    <div>
      <h1>${esc(g._name)}</h1>
      ${alt.length ? `<p class="alt">${alt.map(esc).join('<br>')}</p>` : ''}
      ${labels(g, true) ? `<p class="meta">${labels(g, true)}</p>` : ''}
      <p class="meta">${[esc(g.publisher || ''), esc(releaseText(g))].filter(Boolean).join(' · ')}</p>
      <div class="acts" id="wish">${wishBox(g)}</div>
    </div>
  </section>
  <section class="sec">
    <div class="head"><h2>各區價格</h2><span class="muted small">${esc(stamp(D.generatedAt))} 更新 · 1 USD = ${D.fx.perUSD.TWD.toFixed(2)} TWD</span></div>
    <p class="verdict">${verdict(g)}</p>
    <div class="rows">${priceRows(g)}</div>
  </section>
  <section class="sec"><div class="cols">
    <div>
      <div class="head"><h2>版本</h2></div>
      <dl class="dl">
        <dt>類型</dt><dd>${g.kind === 'ns2e' ? 'Nintendo Switch 2 Edition' : 'Switch 2 原生'}</dd>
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
        <dt>nsuid</dt><dd class="small">${nsuids.join('<br>')}</dd>
      </dl>
    </div>
  </div></section></div>`
  bindWish(g)
  if (!HIST) loadHist().then(() => { if (route().id === g.id) $('.rows').innerHTML = priceRows(g) })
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
      ${alerts.map(a => `<div class="alert"><em class="off">降價</em><a class="link" href="#game-${esc(a.g.id)}">${esc(a.g._name)}</a><span>${REG[a.r]} ${money(a.from, a.cur)} → <b>${money(a.to, a.cur)}</b></span>${a.off ? `<span class="muted small">−${a.off}% · 特價至 ${day(a.end)}</span>` : ''}</div>`).join('')}
      <button class="btn sec" id="ack" type="button">全部標為已讀</button>
    </div>` : ''}
    ${items.length ? `<div class="wl">${items.map(({ id, it, g }) => {
      const low = g._low
      const change = low && it.base ? low.twd - it.base : 0
      return `<div class="wi" data-id="${esc(id)}">
        <a class="art" href="#game-${esc(id)}">${cover(g)}</a>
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
  else if (r.v === 'game') game(byId.get(r.id))
  else if (r.v === 'wishlist') wishPage()
  else list(r.v)
}

async function loadHist() {
  try { HIST = await (await fetch('data/history.json')).json() } catch { HIST = {} }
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
  G = D.games
  for (const g of G) { prep(g); byId.set(g.id, g) }
  const fx = D.fx.perUSD
  $('#src').innerHTML = `${esc(stamp(D.generatedAt))} 更新 · 匯率 1 USD = ${fx.TWD.toFixed(2)} TWD = ${fx.HKD.toFixed(2)} HKD = ${fx.JPY.toFixed(1)} JPY（<a href="https://www.exchangerate-api.com" target="_blank" rel="noopener">ExchangeRate-API</a>）· 遊戲資料來自任天堂台灣、香港、日本、美國官網與 eShop`
  document.addEventListener('error', e => {
    const img = e.target
    if (img.tagName === 'IMG' && img.classList.contains('cv')) img.replaceWith(Object.assign(document.createElement('span'), { className: 'cv ph' }))
  }, true)
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0) })
  render()
  view.firstElementChild?.classList.add('enter')
  onWish()
}

start()
