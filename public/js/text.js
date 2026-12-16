// 名稱正規化與搜尋：Node（抓資料、比對）與瀏覽器（搜尋）共用。
// 台灣區 eShop 常只登記中文名，所以比對時要把各種寫法收斂成同一個 key：
// 全形→半形、大小寫、™®、標點與空白、簡體→繁體、平假名→片假名，
// 以及「Nintendo Switch 2 Edition」的各國寫法。

const EDITION = [
  /nintendo\s*switch\s*2\s*edition/g,
  /ニンテンドースイッチ\s*2\s*エディション/g,
  /switch\s*2\s*(版本|版)/g,
]

// NFKC 會把 ™ 變成「TM」，所以商標符號要先拿掉
const clean = s => String(s ?? '').replace(/[™®©]/g, '')

export function norm(input, s2t) {
  // 拿掉英文字母上的重音（Pokémon → pokemon）；日文濁音符號不在這個範圍，不受影響
  let s = clean(input).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').normalize('NFKC').toLowerCase()
  for (const re of EDITION) s = s.replace(re, ' ns2e ')
  // 平假名 → 片假名，讓「まりお」也能對上「マリオ」
  s = s.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60))
  if (s2t) s = Array.from(s, c => s2t[c] || c).join('')
  return s.replace(/[\s\p{P}\p{S}]+/gu, '')
}

// 遊戲代碼：TW/HK 的 softCode、JP 的 icode、US productCode 的末 5 碼，
// 前 4 碼在各區相同，最後 1 碼是地區別。
export function codeCore(code) {
  if (!code) return null
  const c = String(code).trim().toUpperCase()
  const five = c.length > 5 ? c.slice(-5) : c
  return /^[A-Z0-9]{5}$/.test(five) ? five.slice(0, 4) : null
}

// 從「女神異聞錄４ Revival (Persona 4 Revival)」或「インジャスティス 3 / Injustice 3」
// 取出英文名，用來對上美國區。
export function englishParts(title) {
  const out = []
  const t = clean(title).normalize('NFKC')
  for (const m of t.matchAll(/[(（]([^()（）]*[A-Za-z][^()（）]*)[)）]/g)) out.push(m[1])
  const slash = t.split(/\s\/\s/)
  if (slash.length > 1 && /[A-Za-z]{3}/.test(slash[slash.length - 1])) out.push(slash[slash.length - 1])
  if (/^[\x20-\x7e]+$/.test(t)) out.push(t)
  return out.map(s => s.trim()).filter(Boolean)
}

export function slugify(s) {
  return clean(s).normalize('NFKD').toLowerCase()
    .replace(/['’]/g, '').replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

// 大陸／舊譯名 → 台灣官方譯名。只當作額外候選，原詞仍照樣比對。
const SYNONYMS = [
  [['马力欧', '馬力歐', '马里奥', '馬里奧', '瑪莉歐', '玛利欧'], '瑪利歐'],
  [['塞尔达', '塞爾達', '萨尔达'], '薩爾達'],
  [['大金刚', '大金剛', '森喜刚', '森喜剛'], '咚奇剛'],
  [['精灵宝可梦', '精靈寶可夢', '神奇宝贝', '神奇寶貝', '口袋妖怪', '宝可梦', 'pokemon', 'ポケモン'], '寶可夢'],
  [['喷射战士', '噴射戰士', '漆弹', '漆彈'], '斯普拉遁'],
  [['银河战士', '銀河戰士'], '密特羅德'],
  [['八方旅人'], '歧路旅人'],
  [['火焰之纹章', '火焰之紋章', '火焰纹章', '火焰紋章'], '聖火降魔錄'],
  [['怪物猎人', '怪物獵人'], '魔物獵人'],
  [['生化危机', '生化危機'], '惡靈古堡'],
  [['街头霸王', '街頭霸王'], '快打旋風'],
  [['最终幻想', '最終幻想'], 'final fantasy'],
  [['音速小子'], '索尼克'],
  [['空洞骑士', '空洞騎士'], 'hollow knight'],
  [['哈迪斯', '黑帝斯'], 'hades'],
]

// 每個搜尋詞回傳候選寫法（原詞＋同義詞替換後的寫法）
export function terms(query, s2t) {
  return String(query ?? '').trim().split(/\s+/).map(q => norm(q, s2t)).filter(Boolean).map(t => {
    const alts = new Set([t])
    for (const [from, to] of SYNONYMS) {
      for (const f of from) {
        const k = norm(f, s2t)
        if (t.includes(k)) alts.add(t.replaceAll(k, norm(to, s2t)))
      }
    }
    return [...alts]
  })
}

// 每個搜尋詞都要命中某個名稱；分數愈高愈前面。
export function score(keys, termList) {
  let total = 0
  for (const alts of termList) {
    let best = 0
    for (const t of [].concat(alts)) {
      for (const k of keys) {
        if (!k) continue
        if (k === t) best = Math.max(best, 100)
        else if (k.startsWith(t)) best = Math.max(best, 60)
        else if (k.includes(t)) best = Math.max(best, 30)
      }
    }
    if (!best) return 0
    total += best
  }
  return total
}

// 詳細資料（含介紹、截圖）分成 256 個檔案，遊戲頁只載入需要的那一個
export const SHARDS = 256
export function shard(id) {
  let h = 5381
  for (const c of String(id)) h = (h * 33 + c.charCodeAt(0)) >>> 0
  return h % SHARDS
}
