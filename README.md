# NS2 比價：Switch 2 遊戲資訊與跨區價格比較

台灣、香港、日本、美國 eShop 的 Switch 2 與 Switch 遊戲價格比較網站。不需要後端，資料由抓取腳本產生成靜態 JSON。

## 功能

- **四區價格比較**：台灣／香港／日本／美國 eShop 現價、原價、折扣、特價截止日；可切換新台幣、港幣、日圓、美元顯示，標出四區最低價。
- **繁體中文標示**：依台灣／香港官網、美國商店的支援語言與日本 eShop 的語言欄位判斷。
- **中文名比對**：台灣區常只登記中文名，靠「遊戲代碼」把各區對上同一款（台灣 softCode、日本 icode、美國 productCode 末 5 碼，前 4 碼各區相同）。NS2 Edition 沿用 Switch 1 的代碼、會和 Switch 2 原生遊戲撞號（例如曠野之息 NS2 Edition 與瑪利歐賽車世界都是 AAAAA），所以 Edition 的鍵加上 `E` 前綴分開。沒有代碼時，用中文名裡括號的英文名、日文名裡「/」後的英文名比對。
- **搜尋**：中文、日文、英文、簡體、平假名都可以；全形半形、™®、標點、「Nintendo Switch 2 Edition／Switch 2 版本」等寫法會先統一。
- **Switch 2 版本標示**：Nintendo Switch 2 Edition、僅數位版（沒有盒裝）、可由 Switch 版付費升級；60fps、120fps、4K、HDR、滑鼠操作等強化項目是從官方說明文字擷取，並附原文節錄當證據。
- **收錄範圍**：Switch 2 遊戲（原生與 NS2 Edition）全收；Switch 一代遊戲收台灣或香港 eShop 有上架的。
- **特價列表**：依折扣、即將截止、最低價、跨區價差排序，可指定平台與區域。
- **即將截止**：特價剩 48 小時內的遊戲，封面左上角標示剩幾天或幾小時。
- **願望清單與降價通知**：任一區價格低於上次看到的價格就提醒（導覽列數字＋清單頁），可設目標價，可開啟瀏覽器通知。
- **Steam 對照**：有同名 PC 版的遊戲，遊戲頁會列出 Steam 台灣區價格，並顯示 Metacritic 媒體評分與 Steam 玩家推薦數（任天堂 eShop 沒有公開的玩家評分）。只對上英文名稱相同的遊戲。
- **遊戲介紹**：日本官網的介紹文字、截圖與 YouTube 影片；Switch 2 遊戲另有美國商店的英文介紹。台灣、香港 eShop 的中文介紹沒有公開的取得方式，所以沒有中文介紹。
- **成人擦邊類遊戲**：名稱有明確字眼、整批上架這類遊戲的發行商、或台灣分級 15 歲以上且名稱強調女孩美女的遊戲，不會出現在首頁與列表，搜尋名稱時才會出現。
- **價格歷史**：每次更新時記下有變動的價格（`data/history.json`），遊戲頁顯示史低。

## 使用

```bash
npm install
npm run fetch      # 抓資料（第一次約 10 分鐘，之後有快取會快很多）
npm run serve      # http://localhost:8080
npm test
```

在需要代理伺服器的環境，執行時加上 `NODE_USE_ENV_PROXY=1`。

## 自動更新與部署（GitHub Pages）

`.github/workflows/update.yml` 每 6 小時執行一次，也會在推送到 `main` 或手動觸發時執行：

1. 抓取最新資料（產生 `public/data/games.json`）
2. 把價格歷史 `data/history.json` 與美國商品快取存回 repo
3. 把 `public/` 部署到 GitHub Pages

推送到 `main` 時，如果沒改到 `scripts/fetch.mjs` 或 `data/` 裡的對應資料，會沿用線上網站目前的資料，幾分鐘內就部署完成；否則重新抓取（約 30 分鐘）。要強制重新抓取，到 Actions 頁面手動執行。

第一次設定：repo 的 Settings → Pages → Build and deployment → Source 選「GitHub Actions」，再到 Actions 頁面手動執行一次「更新價格並發布」。

封面圖直接讀任天堂官網的圖片網址，不存進 repo。`games.json` 每次都重新產生，也不進版控。

## 資料來源

| 區域 | 遊戲清單 | 價格 |
| --- | --- | --- |
| 台灣、香港 | 任天堂官網 Switch 2 軟體一覽（`/api/games/switch2`）與站內搜尋（Switch 一代）：中文名、nsuid、代碼、支援語言、盒裝／下載版 | `api.ec.nintendo.com/v1/price` |
| 日本 | 任天堂軟體搜尋（`search.nintendo.jp`）：日文名、代碼、語言、說明文字、可升級標記 | 同上 |
| 美國 | Nintendo 商店的商品資料：英文名、productCode、支援語言、說明 | 同上 |
| Steam | 商店搜尋與 `appdetails`（Metacritic 分數、推薦數、台灣區價格），對應結果快取在 `data/cache/steam.json` | `appdetails` |
| 匯率 | open.er-api.com（ExchangeRate-API） | |

這些都是公開頁面使用的非正式端點，任天堂改版時可能要調整 `scripts/fetch.mjs`。抓取時有間隔，不要把頻率調太高。

美國區要逐頁查商品才拿得到遊戲代碼，結果快取在 `data/cache/us-products.json`，一代遊戲的商品頁回應很慢，所以只查美國商店列表頁上的熱門遊戲，以及英文名猜得到的商品頁，每次最多 `US_LIMIT`（預設 300）頁，之後的排程再慢慢補。名稱只有中文、又不在熱門列表的一代遊戲，可能沒有美國價格，可以在 `data/links.json` 手動補。

## 補資料

- `data/match-report.json`：台灣有上架、但沒對上日本或美國的遊戲。
- `data/links.json`：手動對應，例如 `{ "70010000131657": { "jp": "70010000xxxxxx", "us": "persona-4-revival-switch-2" } }`（鍵可以是台灣 nsuid，或網址裡的遊戲 id，例如 `aaaa`、NS2 Edition 為 `eaaaa`）。
- `data/extra.json`：手動追蹤官網清單沒有的商品（例如 eShop 的組合商品）。在電腦瀏覽器打開 eShop 網頁版的商品頁，網址最後那串 70 開頭的數字就是 nsuid：`[{ "nsuid": "70070000xxxxxx", "name": "逆轉裁判123＋456 組合", "platform": "switch", "regions": ["TW", "HK"] }]`。之後每次更新都會抓它的價格。
- `data/aliases.json`：俗稱，鍵是遊戲 id（網址 `#game-` 後面那段），例如 `{ "aaaa": ["瑪車", "MKW"] }`。
- `data/overrides.json`：說明文字抓不到的強化項目或備註，例如 `{ "<遊戲 id>": { "features": [{ "f": "60fps", "q": "官方公告原文", "src": "公告網址" }], "note": "…" } }`。請只填有官方出處的資訊。

## 結構

```
public/            網站（純 HTML/CSS/JS，無建置步驟）
  js/text.js       名稱正規化與搜尋（前後端共用）
  js/store.js      願望清單存放（瀏覽器 localStorage）
  js/app.js        畫面與路由
  data/            games.json（清單，精簡格式）、d/*.json（遊戲頁的詳細資料、介紹、截圖、評價，分 256 個檔案），都由 fetch 產生
scripts/fetch.mjs  抓取、跨區比對、價格、匯率、歷史
```

## 限制

- 降價通知在使用者打開網站時檢查；要在背景推播，需要另外架推播服務（例如排程跑 fetch 後寄信或 Web Push）。
- 換算匯率是參考值，實際刷卡金額依發卡銀行匯率與手續費。
- 「可付費升級」來自日本 eShop 的標記；強化項目只列出官方說明裡寫到的。

本專案與任天堂無關，資料以各區 eShop 為準。
