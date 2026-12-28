import test from 'node:test'
import assert from 'node:assert/strict'
import { norm, codeCore, englishParts, slugify, score, terms } from '../../public/js/text.js'

const s2t = { 马: '馬', 欧: '歐', 赛: '賽', 车: '車', 宝: '寶', 传: '傳', 说: '說' }

test('全形、商標符號與標點都會被收斂', () => {
  assert.equal(norm('《女神異聞錄４ Revival》'), norm('女神異聞錄4 revival'))
  assert.equal(norm('Mario Kart™ World'), 'mariokartworld')
})

test('簡體可以搜到繁體名稱', () => {
  assert.equal(norm('马力欧赛车', s2t), norm('瑪利歐賽車'.replace('瑪', '马').replace('利', '力'), s2t))
  assert.ok(norm('瑪利歐賽車世界').includes('賽車'))
  assert.ok(norm('宝可梦传说', s2t).startsWith('寶可梦傳說'))
})

test('各區 Switch 2 Edition 寫法視為同一個詞', () => {
  const a = norm('寶可夢傳說 Z-A Nintendo Switch 2 Edition')
  const b = norm('寶可夢傳說 Z-A Switch 2 版本')
  assert.equal(a, b)
  assert.equal(norm('ゼルダの伝説 ニンテンドースイッチ2 エディション'), norm('ゼルダの伝説 Nintendo Switch 2 Edition'))
})

test('平假名可以搜片假名名稱', () => {
  assert.equal(norm('まりおかーと'), norm('マリオカート'))
})

test('遊戲代碼取前四碼，跨區相同', () => {
  assert.equal(codeCore('ab95c'), 'AB95')
  assert.equal(codeCore('AB95A'), 'AB95')
  assert.equal(codeCore('BEEPAAAAA'), 'AAAA')
  assert.equal(codeCore(''), null)
})

test('從中文或日文名稱取出英文名', () => {
  assert.deepEqual(englishParts('女神異聞錄４ Revival (Persona 4 Revival)'), ['Persona 4 Revival'])
  assert.deepEqual(englishParts('インジャスティス™ 3 / Injustice™ 3'), ['Injustice 3'])
  assert.equal(slugify('Injustice™ 3'), 'injustice-3')
})

test('搜尋：每個詞都要命中，完全相符排最前', () => {
  const keys = ['瑪利歐賽車世界', 'mariokartworld'].map(k => norm(k))
  assert.ok(score(keys, terms('瑪利歐 世界')) > 0)
  assert.equal(score(keys, terms('瑪利歐 薩爾達')), 0)
  assert.ok(score(keys, terms('mario kart world')) > 0)
  assert.ok(score(keys, terms('瑪利歐賽車世界')) > score(keys, terms('賽車')))
})

test('大陸譯名也能找到台灣官方譯名', () => {
  const keys = [norm('瑪利歐賽車世界')]
  assert.ok(score(keys, terms('马力欧赛车', s2t)) > 0)
  assert.ok(score([norm('咚奇剛 蕉力全開')], terms('大金刚')) > 0)
  assert.ok(score([norm('大金剛 舊名')], terms('大金剛')) > 0, '原詞仍要能比對')
})


test('分片編號固定且在範圍內', async () => {
  const { shard, SHARDS } = await import('../../public/js/text.js')
  assert.equal(shard('aaaa'), shard('aaaa'))
  for (const id of ['aaaa', 'eaaaa', 'saaaa', 'n70010000119862']) assert.ok(shard(id) >= 0 && shard(id) < SHARDS)
})

test('英文重音不影響搜尋，pokemon 也找得到寶可夢', () => {
  assert.equal(norm('Pokémon LEGENDS Z-A'), norm('pokemon legends z-a'))
  assert.ok(score([norm('寶可夢傳說 Z-A')], terms('pokemon')) > 0)
  assert.ok(score([norm('Pokémon™ Legends: Z-A')], terms('pokemon za')) > 0)
  assert.equal(norm('ガ'), norm('が'), '日文濁音保留')
  assert.notEqual(norm('ガ'), norm('カ'))
})

test('日文漢字（字表）可以用繁體搜到', () => {
  const map = { 転: '轉', 歩: '步', 険: '險', 覚: '覺' }
  const keys = [norm('大逆転裁判1＆2　-成歩堂龍ノ介の冒險と覺悟-', map)]
  assert.ok(score(keys, terms('大逆轉裁判1 2', map)) > 0)
  assert.ok(score(keys, terms('成步堂', map)) > 0)
})

