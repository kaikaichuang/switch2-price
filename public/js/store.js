// 願望清單存放在瀏覽器的 localStorage（只在這台裝置、這個瀏覽器）
const KEY = 'ns2p.wish.v1'

export function wishlist(onChange) {
  let items = {}
  try { items = JSON.parse(localStorage.getItem(KEY) || '{}') || {} } catch { items = {} }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(items)) } catch {} }
  return {
    all: () => items,
    get: id => items[id],
    put(id, v) { items = { ...items, [id]: v }; save(); onChange() },
    remove(id) { const { [id]: _, ...rest } = items; items = rest; save(); onChange() },
  }
}
