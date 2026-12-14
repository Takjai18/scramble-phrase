# 🀄 翻方言（`scramble-phrase`）— 跨團契通用網頁版文字重組破冰遊戲

> ⚠️ **部署前強制檢查（DEV-ONLY 清除確認）**  
> 在 `git push origin main` 部署到正式環境之前，**必須確認** `index.html` 內所有 `<!-- DEV-ONLY START -->` ... `<!-- DEV-ONLY END -->` 區塊及 `#dev-download-bundle-btn`（「📦 下載部署包」按鈕與內嵌打包腳本）已完全刪除。  
> 若你係透過遊戲右上角 `📦 下載部署包` 匯出的 `.zip`，內裡的 `index.html` 已自動剝離全部 `DEV-ONLY` 區塊；但若直接複製本地檔案，請先執行下方清理指令或手動核對。

---

## 1. 專案檔案結構

本專案採用 **Mode C 單一 Cloudflare Worker + Static Assets + Durable Objects（SQLite Free Tier）** 架構，**切勿額外建立獨立 Cloudflare Pages 網站**：

```text
scramble-phrase/
├── index.html       # 前端主程式（內含 Mode C 主持／手機雙介面 ＋ Mode A 單螢幕主持模式 ＋ 85 題團契題庫）
├── worker.js        # Cloudflare Worker 入口 ＋ ScrambleRoom Durable Object（原子搶答驗證、伺服器計時與漸進提示）
├── wrangler.toml    # Cloudflare Worker 設定（Static Assets + SQLite Durable Object Migration）
├── .assetsignore    # 確保 Static Assets 只對外提供 index.html，不暴露 worker.js / wrangler.toml / README.md
└── README.md        # 本部署手冊（給 Grok Build / Wrangler 從零部署）
```

- **正式上線網址**：`https://scramble-phrase.ymtwill.workers.dev/`
- **視覺模板**：`cozy-tabletop`（日系桌遊咖啡廳：米白卡紙底紋、厚實木質字塊、Web Audio 木塊敲擊音效）
- **雙模式切換**：
  - **Mode C（多人手機搶答）**：大螢幕開房顯示 QR Code，2–30+ 位團友免下載直接掃碼上機重組字塊搶分。
  - **Mode A（純投影單螢幕主持）**：零伺服器依賴（離線可用），適合分組舉手搶答或長者組，由主持按鍵判分。

---

## 2. Phase 1：建立獨立 GitHub Repository

在終端機或 **Grok Build** 中執行：

```bash
# 1. 進入專案資料夾
cd ~/Desktop/scramble-phrase

# 2. （若非透過「📦 下載部署包」匯出）先剝離 index.html 內的 DEV-ONLY 區塊
node -e '
const fs = require("fs");
let html = fs.readFileSync("index.html", "utf8");
html = html.replace(/<!-- DEV-ONLY START -->[\s\S]*?<!-- DEV-ONLY END -->/g, "");
fs.writeFileSync("index.html", html, "utf8");
console.log("DEV-ONLY check:", html.includes("dev-download-bundle-btn") ? "FAIL" : "CLEAN");
'

# 3. 初始化 Git 並推送至獨立 Repo（Takjai18/scramble-phrase）
git init
git branch -M main
git add index.html worker.js wrangler.toml .assetsignore README.md
git commit -m "feat: initial release of scramble-phrase (Mode C + Mode A)"
gh repo create Takjai18/scramble-phrase --public --source=. --remote=origin --push
```

---

## 3. Phase 2：部署至 Cloudflare Workers（單一 Worker + Static Assets + Durable Objects）

> **重要**：Mode C 遊戲**只部署單一 Cloudflare Worker**（由 `wrangler.toml` 的 `[assets]` 同時提供 `index.html` 與 `/api/room/:pin` WebSocket），**不要**另外開 Cloudflare Pages 專案。

```bash
# 1. 登入 Cloudflare（首次使用）
npx wrangler login

# 2. 本地試跑（可即時測試手機 WebSocket 連線）
npx wrangler dev

# 3. 正式部署至 https://scramble-phrase.ymtwill.workers.dev/
npx wrangler deploy
```

部署成功後，先檢查健康端點是否正常回應：

```bash
curl -s https://scramble-phrase.ymtwill.workers.dev/api/health
# 預期回應：{"status":"ok","game":"scramble-phrase","ts":...}
```

---

## 4. Phase 3：同步加卡至 `kyc-joshua` 及 `kyc-daniel` 兩站 `#icebreaking`

為確保跨團契共用，部署完成後請在 **兩個主站 Repo** 的 `#icebreaking` 遊戲列表中同步加入《翻方言》卡片（統一使用分類標籤及 `#E63E7A` `開遊戲` CTA 按鈕）：

1. **`Takjai18/kyc-joshua`** → 上線網址 `https://kyc-joshua.pages.dev/#icebreaking`
2. **`Takjai18/kyc-daniel`** → 上線網址 `https://kyc-daniel.pages.dev/#icebreaking`

### 卡片資料規格（可直接交給 Grok Build 套入兩站現有卡片結構）

- **遊戲標題**：`🀄 翻方言`
- **分類標籤**：`文字重組` / `全場搶答`（支援手機＋單螢幕）
- **簡介**：`將打亂字序的聖經金句、廣東話俗語與經典詩歌鬥快還原！支援全場手機掃碼搶答（連勝倍率＋漸進提示）及單螢幕舉手主持模式。`
- **連結網址**：`https://scramble-phrase.ymtwill.workers.dev/`
- **按鈕樣式**：主色 `#E63E7A`、白字，文字為 `開遊戲`（`target="_blank" rel="noopener noreferrer"`）

```html
<!-- 參考卡片 HTML（請按各站現有 CSS class 微調外框） -->
<article class="game-card">
  <div class="game-card-badges">
    <span class="badge">文字重組</span>
    <span class="badge">手機搶答 / 單螢幕</span>
  </div>
  <h3>🀄 翻方言</h3>
  <p>將打亂字序的聖經金句、廣東話俗語與經典詩歌鬥快還原！支援全場手機掃碼即時搶答及純投影舉手模式。</p>
  <a href="https://scramble-phrase.ymtwill.workers.dev/"
     target="_blank"
     rel="noopener noreferrer"
     style="background:#E63E7A;color:#FFFFFF;border-radius:9999px;padding:10px 22px;font-weight:700;text-decoration:none;display:inline-block;">
    開遊戲
  </a>
</article>
```

---

## 5. Phase 4：上線驗收清單（Live Verification Checklist）

- [ ] **DEV-ONLY 已清空**：開啟 `https://scramble-phrase.ymtwill.workers.dev/`，頂部導覽列**不會**出現 `📦 下載部署包`，檢視網頁原始碼不含 `DEV-ONLY`。
- [ ] **跨團契中性介面**：全頁無硬編碼任何特定團契名稱。
- [ ] **Mode C 多人搶答**：
  - [ ] 電腦開房產生 4 位房號與清晰 QR Code，手機掃碼自動進入加入畫面。
  - [ ] 2 部以上手機同時點擊木質字塊並提交，伺服器準確判定名次、速度加分、首殺加分與 Combo 倍率。
  - [ ] 每隔設定秒數（預設 12 秒）大螢幕與手機同步亮起漸進提示（首字 → 尾字 → 關鍵錨點）。
  - [ ] 手機中途重新整理網頁，分數、連勝與當前題目自動恢復不斷線。
- [ ] **Mode A 單螢幕主持**：切換至 `🖥️ 單螢幕投影主持`，可自訂 2–6 組組名、倒數計時、漸進提示及主持按鍵判分。
- [ ] **設定與題庫（`⚙️ 設定/題庫`）**：可勾選 4 大內置分類（共 85 題）、即場貼上自訂句子自動洗牌、以及匯入／匯出 JSON 題庫。
- [ ] **主持後台與快捷鍵（`🛠️ 主持後台`）**：暫停／繼續（`Space`）、下一題（`ArrowRight`）、立即給提示（`H`）、手動加減分與提早結算運作正常；在輸入框打字時不會誤觸快捷鍵。
- [ ] **雙主站入口已同步**：`kyc-joshua.pages.dev/#icebreaking` 及 `kyc-daniel.pages.dev/#icebreaking` 均可見到《翻方言》卡片並正確跳轉。
