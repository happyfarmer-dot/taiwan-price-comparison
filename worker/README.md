# ☁️ Cloudflare Workers 免費雲端 API 部署指南

本目錄提供免費的 Cloudflare Workers API，讓比價網頁具備：
1. **多平台即時查價**（同時抓取 PChome 24h、屈臣氏、家樂福線上，1～2 秒回傳）
2. **實體門市共享回報資料庫（Cloudflare KV）**：所有使用者在門市 5 秒回報的最新價錢、分店與時間，即時同步給大家查看。

## 3 步驟免費部署（約 2 分鐘）

1. **登入 Cloudflare**（免費帳號每日含 100,000 次請求）：
   ```bash
   cd worker
   npx wrangler login
   ```
2. **建立免費 KV 共享資料庫**，並將終端機輸出的 `id` 貼到 `worker/wrangler.toml` 的 `REPLACE_WITH_YOUR_KV_NAMESPACE_ID`：
   ```bash
   npx wrangler kv namespace create PRICE_REPORTS
   ```
3. **部署上線**：
   ```bash
   npx wrangler deploy
   ```
   部署完成後會取得一個網址（例如 `https://taiwan-price-api.你的帳號.workers.dev`）。

## 連接到比價網頁
打開線上比價網頁 → 點擊 **`⚙️ 進階篩選`** → 在 **「☁️ 雲端即時查價 API」** 欄位貼上您的 Worker 網址並按「儲存連線」，即可立即啟用多平台即時查價與雲端共享門市回報！
