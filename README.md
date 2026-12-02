# 報名系統部署說明

整體架構：**網站（GitHub Pages）** → 使用者用 Google 登入 → 網頁把登入憑證與報名資料送到 **Apps Script API** → API 向 Google 驗證憑證，通過後寫入 **Google 試算表**，並寄出確認信。

你會用到三個檔案：

| 檔案 | 放哪裡 |
|---|---|
| `index.html` | GitHub 倉庫（GitHub Pages） |
| `apps-script/Code.gs` | 報名試算表的 Apps Script |
| 本說明 | 部署時照著做 |

---

## 一、建立 Google 登入用的「用戶端 ID」（約 10 分鐘）

1. 開啟 <https://console.cloud.google.com/>，建立一個新專案（例如「星辰聯盟報名」）。
2. 左側選單 **API 和服務 → OAuth 同意畫面**：
   - 使用者類型選「外部」。填寫應用程式名稱（例如「谷哥創業俱樂部 RE:START 報名」）、支援電子郵件。
   - 範圍只需要預設的 `email`、`profile`、`openid`（不需要敏感範圍，因此不必經 Google 審核）。
   - 完成後把發布狀態按「發布應用程式」，否則只有測試使用者能登入。
3. **憑證 → 建立憑證 → OAuth 用戶端 ID**，類型選「網頁應用程式」。
   - 「已授權的 JavaScript 來源」加入：
     - `https://你的帳號.github.io`（只填網域，不含路徑）
     - 若有自訂網域，也加入，例如 `https://restart.example.com`
     - 本機測試用：`http://localhost:8080`
   - 「已授權的重新導向 URI」不需要填。
4. 複製產生的「用戶端 ID」（結尾是 `.apps.googleusercontent.com`），下面會用到。

> Google 登入無法在直接雙擊開啟的 `file://` 網頁上運作，本機測試請用 `python3 -m http.server 8080` 開啟 `http://localhost:8080`。

## 二、建立試算表與報名 API

1. 建立一份新的 Google 試算表，命名「星辰聯盟報名」。
2. **擴充功能 → Apps Script**，把預設內容全部換成 `Code.gs` 的內容。
3. 修改最上方的 `CONFIG`：
   - `CLIENT_ID`：貼上第一步的用戶端 ID
   - `SESSION_ID`：與網頁 `event-config` 的 `sessionId` 一致
   - `CAPACITY`（名額，0＝不限）、`DEADLINE`（截止時間）、`CONTACT_EMAIL`、`NOTIFY_ADMIN`：待主辦方確認後填寫
4. 工具列選函式 `authorize` → 執行，依畫面完成授權（外部連線與寄信權限；會出現「Google 尚未驗證這個應用程式」，選「進階 → 前往…」即可，這是你自己的腳本）。
5. 重新整理試算表，上方會出現「報名管理」選單 → 點「初始化報名工作表」。
6. **部署 → 新增部署 → 類型：網頁應用程式**
   - 執行身分：**我**
   - 誰可以存取：**所有人**
   - 部署後複製「網頁應用程式網址」（結尾是 `/exec`）。
7. 之後只要修改過 `Code.gs`，要到「部署 → 管理部署作業 → 編輯 → 版本：新版本」才會生效。

> 如果你使用 Google Workspace 帳號，且「誰可以存取」選不到「所有人」，需請 Workspace 管理員允許外部存取。

## 三、設定網頁

開啟 `index.html`，找到最上方的 `event-config`，填入：

```
"googleClientId": "你的用戶端ID.apps.googleusercontent.com",
"apiUrl": "https://script.google.com/macros/s/……/exec",
"capacity": 名額數字（需與 Code.gs 的 CAPACITY 一致）,
"registrationDeadline": "與 Code.gs 的 DEADLINE 一致的文字說明",
"refundPolicyUrl": "活動與退款規則頁面網址",
"privacyPolicyUrl": "個資告知頁面網址",
"contactEmail": "官方聯絡信箱"
```

頁面只有在 `status` 為 `"open"` 且上面必要欄位都填妥時，才會顯示匯款資訊與報名入口。

**建議的上線順序**

1. `status` 先維持 `"draft"`。網址後面加 `?test=1`（例如 `https://…/index.html?test=1`）可預覽報名流程。
2. 用自己的 Google 帳號走一遍：登入 → 送出 → 收到「已收到報名」信 → 試算表出現一列 → 選取該列，點「報名管理 → 核款通過並寄報名成功信」→ 重新登入看到「報名成功」。
3. 測試資料請在試算表刪除，再把 `status` 改成 `"open"`。

## 四、放上 GitHub Pages

1. 在 GitHub 建立倉庫（公開）。
2. 上傳 `index.html`（檔名必須是 `index.html`）。
3. **Settings → Pages → Build and deployment**：Source 選「Deploy from a branch」，Branch 選 `main`、資料夾 `/ (root)`。
4. 幾分鐘後網址為 `https://你的帳號.github.io/倉庫名稱/`。**注意：** 第一步「已授權的 JavaScript 來源」只填 `https://你的帳號.github.io`，不含倉庫名稱。
5. 正式上線、確認網址後：移除 `index.html` 內 `<meta name="robots" content="noindex">`，並補上 `canonical`、`og:url`、`og:image`（檔案內有註解提醒）。

> GitHub 公開倉庫的內容任何人都看得到。請**不要**把試算表網址、管理者信箱或任何金鑰寫進 `index.html`（`apiUrl` 與用戶端 ID 本來就是公開的，沒問題）。

## 五、日常營運

1. 打開試算表「報名」工作表，會看到所有報名（狀態：待核款）。
2. 對照銀行入帳（帳號後 5 碼）或 LINE Pay 名稱，確認款項。
3. 選取已核對的列 → **報名管理 → 核款通過並寄「報名成功」信**。
4. 需要取消的列 → **標記為已取消**（不寄信；該 Email 之後可重新報名，名額也會釋出）。
5. 「核款備註」欄可自由記錄。

## 六、重要提醒

- **為什麼後端要驗證登入憑證**：網頁傳來的 Email 可以被任何人偽造。`Code.gs` 會用 Google 簽發的憑證向 Google 查證（檢查用戶端 ID、有效期限、Email 已驗證），通過才採用其中的 Email。名額、截止、重複報名也都在後端判斷，網頁上的檢查只是方便使用者。
- **每個 Email 只能報名一次**（已取消的除外）；重複登入會直接看到自己的報名狀態。
- **寄信上限**：一般 Gmail 帳號每天約 100 封、Workspace 約 1,500 封。每筆報名最多寄 2 封（收到、成功）。
- **個資**：目前蒐集 Email、姓名、手機、付款核對資訊。請在「個資告知」頁面說明蒐集目的、保存期限與聯絡方式（內容待主辦方確認），試算表只分享給必要人員，活動結束後依規定刪除。
- **名額**：`CAPACITY` 含「待核款」與「已確認」。若要「核款後才佔名額」，需修改 `activeCount_()`。
- **備份**：定期下載試算表備份。
