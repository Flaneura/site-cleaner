# 隐私政策与权限说明 (PRIVACY.md)

生效日期：2026-11-26  
适用版本：Site Cleaner v0.1.0 及后续遵循同一架构的版本

---

## 1. 隐私承诺摘要

Site Cleaner 是一款**完全本地运行**的浏览器扩展：

- **零数据收集**：我们不向开发者或第三方收集、上传或共享浏览数据。扩展仅在 Chrome 本地保存功能所需的规则、站点 Origin 和可选日志，见下文。
- **零外部通信**：扩展不包含任何远程服务器地址、API 调用、第三方统计（Analytics/Telemetry）或外部 CDN 资源。
- **零内容读取**：扩展不申请任何网站的主机权限（`host_permissions`），不向网页注入任何脚本，无法也不会读取网页正文、表单输入、密码或 Cookie 内容。

---

## 2. 浏览器权限最小化说明

Site Cleaner 仅在 `manifest.json` 中申请完成核心功能所必需的 4 项基础 API 权限：

| 权限名称 | 用途说明 | 安全边界约束 |
| :--- | :--- | :--- |
| `storage` | 在本地 `chrome.storage.local` 与 `chrome.storage.session` 中保存用户配置的网站清理规则、全局开关、待补偿任务队列、必要的已访问 Origin 映射以及可选的脱敏日志。 | 仅保存在当前浏览器本地配置目录，扩展不主动同步或上传这些记录。 |
| `history` | 调用 `chrome.history.search()` 检索与用户规则严格匹配的访问记录，并调用 `chrome.history.deleteUrl()` 逐条删除匹配 URL。 | 仅针对用户主动添加的域名执行精确 `hostname` 比对与删除；绝不调用 `deleteAll()` 或 `deleteRange()`，绝不保存历史标题或查询参数。如果开启了 Chrome 历史同步，Chrome 自身可能把历史删除同步到其他设备。 |
| `browsingData` | 调用 `chrome.browsingData.remove({ origins }, { cache: true })` 按精确 Origin 清理目标网站的 HTTP 网络缓存。 | 仅传递 `{ cache: true }` 且要求非空合法 `origins` 列表；绝不清理 Cookies、LocalStorage、IndexedDB、CacheStorage、密码或其它站点数据。 |
| `tabs` | 监听标签页关闭与导航变更（获取标签页 `url` / `pendingUrl` 的域名与 Origin），判断目标网站最后一个标签页是否已关闭，并在 Popup 中展示当前标签页域名。 | 替代高风险的 `<all_urls>` 主机权限；无法读取网页 DOM 内容、网络请求正文或认证凭据。 |

---

## 3. 本地数据处理与脱敏机制

1. **网站规则与偏好设置**  
   存储在 `chrome.storage.local`，用户可随时在设置页查看、编辑、删除或导出为本地 JSON 文件。卸载扩展时，Chrome 会自动清除扩展专属存储。
2. **已观测 Origin 与会话标签页状态**  
   为准确区分 `http://` / `https://`、子域名及自定义端口，并在 Service Worker 休眠或浏览器异常退出后正确恢复清理任务，扩展仅在自动清理启用时对已启用规则的网站临时记录 `scheme://host[:port]` 级别的 Origin（不含路径、不含参数），并在缓存清理完成后及时回收非活动 Origin。
3. **清理日志（可选）**  
   - 日志仅记录：执行时间戳、规则域名、触发原因（如标签页关闭、离开站点、启动补偿、手动清理）、删除的历史 URL 数量、HTTP Cache API 执行状态、任务完成状态及预定义错误码，不保存浏览器错误原文。
   - **严格脱敏**：绝不记录完整访问 URL、URL 查询参数（Query Params）、片段标识符（Hash）或网页标题。
   - 最多保留最近 **100 条**日志及一条最近摘要。清空日志会同时清除摘要；关闭日志会清除摘要并停止写入新日志，已存日志可手动清空。规则列表仍可显示规则最近一次清理的状态与时间。
