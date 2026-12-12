# Noah Project｜專案管理

Noah 的專案管理前端，透過 Native Federation 由 [Noah Shell](https://github.com/Dandy1103/noah-shell) 載入。主要功能是「我的專案」、「我的工作」和各專案的工作看板。專案、成員權限與工作單資料由 [Noah Core](https://github.com/Dandy1103/noah-core) 提供。

## 本機開發

建議使用與 CI 相同的 Node.js **26.13.1**。將下列三個 repo 放在同一層，不需要啟動其他 remote：

```text
noah-workspace/
├── noah-dev/
├── noah-shell/
└── noah-project/
```

第一次安裝前，確認已能讀取 GitHub Packages 的 `@dandy1103` 套件。尚未登入請依 [Noah Dev 的初始化說明](https://github.com/Dandy1103/noah-dev#開始使用) 設定。憑證留在自己的環境，不要寫進 repo。

從上面的工作區目錄開始執行：

```bash
cd noah-dev
npm ci
cd ../noah-shell
npm ci
cd ../noah-project
npm ci
npm start
```

之後日常開發只要在 `noah-project` 跑 `npm start`。它會呼叫 Noah Dev，先等 Project remote 就緒，再啟動或沿用 Shell。

| 用途 | 位址 |
| --- | --- |
| 開啟 Project | [http://localhost:4200/project](http://localhost:4200/project) |
| 確認 remote 是否就緒 | [http://localhost:4315/remoteEntry.json](http://localhost:4315/remoteEntry.json) |

### 登入與資料環境

本機只啟動前端，不需要 `.env.local`、本機 Core 或 PostgreSQL。從 Shell 進入時，`/api` 和登入請求由 Shell 的開發 proxy 轉到 Noah Platform，再由部署設定決定使用哪個 Core 和資料庫。**跑在 localhost 不代表資料在本機**，測試寫入前先確認環境並使用測試工作單。

## 從哪裡開始改

| 要改的東西 | 位置 |
| --- | --- |
| 路由與共用登入檢查 | `src/app/app.routes.ts`，匯出 `remoteRoutes` 給 Shell |
| 我的專案 | `src/app/pages/my-projects/` |
| 我的工作、Project 外框與共用工作單詳情 | `src/app/components/workspace-layout/` |
| 看板、欄位分組與拖曳 | `src/app/pages/project-board-page/project-roadmap/` |
| 工作單新增／編輯 | 看板目錄下的 `work-item-editor/`；討論、子工作和圖片視窗各有自己的元件 |
| API、專案導向及狀態 | `src/app/core/`；先看 `project-api.service.ts`、`project-workspace.store.ts` |

專案看板路徑是 `/project/projects/:projectSlug/board`。「總覽」與「人力總覽」目前仍是佔位頁。

## 工作單如何儲存

- 名稱、狀態、工作流、說明、負責人、截止日、標籤、協作者、關聯專案與相關工作單，走 `PATCH /api/projects/{projectId}/work-items/{workItemId}`。只送這次改的欄位；同一欄位已被其他人更新時，重新讀取再改，不覆蓋對方的值。
- 新增／刪除工作單、子工作、附件、討論和看板設定目前仍使用原有的看板儲存。改動這些流程時，不要直接移除整板 PUT。
- 「已完成」是依狀態顯示的總覽。完成卡仍保留原本的工作流，不能靠拖進「已完成」欄來完成。

Request、response 和錯誤格式請看 [Noah Core 的 Project API 文件](https://github.com/Dandy1103/noah-core/blob/master/PROJECT-API.md)。

## 建置、格式化與發布

```bash
npm run build            # 本機正式建置，不會發布
npx prettier . --check   # 只檢查排版，不寫檔
```

使用 VS Code 時，安裝 **Prettier - Code formatter**。本 repo 已設定存檔格式化，也可以用 Windows 的 `Shift+Alt+F` 手動格式化目前檔案。跨檔案的大量排版建議和功能調整分開提交。

- `develop`：日常開發與整合。
- `master`：穩定版與正式發布來源。推送到 `master` 時，[發布流程](.github/workflows/publish-platform.yml) 會建置 remote、發布 OCI 產物到 GHCR，再通知 Noah Platform 更新；推送到 `develop` 不會觸發這條正式發布流程。

共用慣例請看 [Noah 前端開發規則](https://github.com/Dandy1103/noah-dev/blob/master/FRONTEND-DEVELOPMENT.md)。

## 常見問題

- **`npm ci` 回 401／403**：先確認自己的 GitHub Packages 登入和套件讀取權限，再重試。
- **4200 打得開，但 Project 載不進去**：先看 4315 的 `remoteEntry.json`；沒有回應時，先找 `[Remote project]` 的第一個編譯錯誤。
- **終端還在跑**：`npm start` 是監看模式，會等下一次檔案改動；要停止才按 `Ctrl+C`。
