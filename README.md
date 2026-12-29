# 皇帝用膳日記

宮廷風的三餐打卡日記，可以加到手機主畫面。

- 網頁放在 GitHub Pages，紀錄和照片放在 Supabase。這個專案裡沒有任何個人資料。
- 要用腰牌碼登入才讀得到、寫得進資料，權限規則在 `supabase/migrations/0001_init.sql`。
- 臣子也能記自己的伙食，存成 `staff/日期-餐`，皇上可以批「賞、知道了、寒酸」。
- 用膳提醒由資料庫排程呼叫 `supabase/functions/remind`。時間寫在 `0001_init.sql` 最後，用的是 UTC，台北要加 8 小時。

| 檔案 | 用途 |
|---|---|
| `index.html` | 日記本體 |
| `backend.js` | 登入、同步、照片、提醒、離線 |
| `config.js` | Supabase 的網址和公開金鑰 |
| `sw.js` | 離線打開和顯示推播 |
| `version.txt` | 版本號，手機靠它知道有沒有新版。改完任何檔案都要跟 `index.html` 裡的 build 一起換 |
| `subject-model.json` | 摳圖用的 U2Net-p 模型 |

摳圖模型來自 [U-2-Net](https://github.com/xuebinqin/U-2-Net)（Apache License 2.0），在使用者的裝置上執行。`vendor/supabase.js` 是 supabase-js（MIT）。
