# Chrome Extension Manifest V3 官方 API 可行性验证报告

验证日期：2026-11-26  
目标运行环境：Google Chrome（Manifest V3，本地验证环境版本 Chrome 158，兼容 macOS / Windows 现代 Chrome）

---

## 1. 参考官方文档清单

1. **Chrome Browsing Data API**：`https://developer.chrome.com/docs/extensions/reference/api/browsingData`
2. **Chrome History API**：`https://developer.chrome.com/docs/extensions/reference/api/history`
3. **Chrome Tabs API**：`https://developer.chrome.com/docs/extensions/reference/api/tabs`
4. **Chrome Storage API**：`https://developer.chrome.com/docs/extensions/reference/api/storage`
5. **Extension Service Worker Lifecycle**：`https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle`

---

## 2. 逐项技术可行性与边界结论

### 2.1 浏览历史精确清理（`chrome.history`）
- **API 行为核实**：
  - `chrome.history.search(query)` 默认仅检索最近 24 小时（`startTime` 未指定时默认为 `now - 24h`）且默认 `maxResults = 100`。
  - `query.text` 会同时匹配 URL 与页面标题中的子串，因此返回结果可能包含非目标网站（例如搜索页 URL 参数中带有目标域名字符串）。
  - `chrome.history.deleteUrl({ url })` 会精确删除该完整 URL 对应的全部历史访问记录，不影响任何其他 URL。
- **工程实现方案**：
  - 显式传入 `startTime: 0`、`maxResults: 1000` 并结合 `endTime` 游标分页循环检索，辅以已检视非匹配 URL 集合避免死循环，确保全量历史记录（不受 24 小时与 100 条默认上限限制）均被扫描。
  - 对每条候选记录使用 `new URL(item.url)` 解析，仅当协议为 `http:` / `https:` 且 `hostname` 通过严格规则匹配时，才调用 `chrome.history.deleteUrl({ url: item.url })`。
  - 全程禁用 `deleteAll()`、`deleteRange()` 与 `browsingData.removeHistory()`。

### 2.2 HTTP Cache 按 Origin 清理（`chrome.browsingData`）
- **API 行为核实**：
  - `chrome.browsingData.remove(RemovalOptions, DataTypeSet)` 支持通过 `RemovalOptions.origins` 针对特定 Origin 列表删除数据。
  - 官方文档明确指出：`origins` 过滤器适用于 `cache`、`cookies` 及各类网站存储（`cacheStorage`、`localStorage`、`indexedDB` 等）；而专用的 `chrome.browsingData.removeCache()` 不支持按站点精细过滤或存在全局清理风险，因此**必须使用通用方法 `chrome.browsingData.remove({ origins: targetOrigins }, { cache: true })`**。
  - `DataTypeSet` 中 `cache` 对应浏览器标准网络层 HTTP Cache，而 `cacheStorage` 对应 Service Worker Cache API，二者完全独立。仅传 `{ cache: true }` 不会删除 `cookies`、`localStorage`、`indexedDB`、`cacheStorage` 或 `serviceWorkers`。
  - `origins` 格式必须为严格的 `scheme://host[:port]`（例如 `"https://example.com"`、`"http://sub.example.com:8080"`），不能带尾部斜杠或路径，且不能同时混用 `excludeOrigins`。
- **工程实现方案与已知限制**：
  - 维护持久化 `observedOrigins`（从匹配标签页访问及历史记录 URL 中提取真实 `url.origin`），并在执行缓存清理前对每个 Origin 进行 `new URL()` 归一化与规则二次校验。
  - 若 `targetOrigins` 为空数组，遵循 Fail-Closed 原则直接跳过缓存 API 调用（标记为 `skipped_no_origins`），绝不传空对象触发全局缓存清理。
  - 已知限制已在 `README.md` 说明：第三方独立域名 CDN 缓存不属于目标域名 Origin；此外 Chromium 渲染进程内存缓存（In-Memory Resource Cache）在标签页仍存活时可能保留已加载资源引用，而在最后一个标签页关闭后（模式 A/B/C 的标准触发时机）清理磁盘/网络 HTTP Cache 效果最佳。

### 2.3 标签页状态监听与最小权限（`chrome.tabs`）
- **API 行为核实**：
  - 声明 `"tabs"` 权限后，`chrome.tabs.query()`、`chrome.tabs.get()` 与 `chrome.tabs.onUpdated` 即可访问 `Tab.url` 和 `Tab.pendingUrl`，**无需声明任何 `host_permissions`（如 `<all_urls>`）**。
  - `chrome.tabs.onRemoved(tabId, removeInfo)` 触发时标签页已从浏览器销毁，事件参数不含该标签页关闭前的 URL。
- **工程实现方案**：
  - 在 `chrome.storage.local` 中持久化维护 `tabId -> { url, origin, hostname, windowId }` 映射表，并在 `tabs.onUpdated`、`tabs.onCreated`、`tabs.onReplaced` 及初始化快照时同步更新。
  - 当 `tabs.onRemoved` 触发时（即使后台 Service Worker 此前已因 30 秒空闲被销毁并刚刚重启），从持久化映射表中读取被关闭标签页的最后域名，并结合 `chrome.tabs.query({})` 检查所有窗口剩余打开标签页，精确判定是否为最后一个匹配标签页。

### 2.4 Manifest V3 Service Worker 生命周期与退出补偿（`chrome.storage`）
- **API 行为核实**：
  - Manifest V3 Service Worker 在约 30 秒无事件后会自动休眠销毁内存变量。
  - 浏览器关闭（尤其 macOS `Cmd+Q` 整体退出或进程崩溃/`kill -9`）时，Chrome 不保证触发全部 `tabs.onRemoved` 事件，也不保证未完成的异步 API 能执行完毕。
  - `chrome.storage.session` 在同一次浏览器运行会话内跨 Service Worker 休眠持久保留，但在浏览器关闭或崩溃重启后会自动清空。
- **工程实现方案**：
  - 利用 `chrome.storage.session` 写入会话启动标识区分「同一浏览器会话内的 Service Worker 唤醒」与「浏览器重启后的全新会话」。
  - 在标签页访问规则站点时同步标记 `sessionDirtyRules` 并持久化 `pendingTasks`。窗口关闭时立即尝试清理；若未能在进程退出前完成，下次启动时在初始化流程（兼容 `runtime.onStartup` 与首次事件唤醒）自动读取遗留 `pendingTasks` 与上一会话遗留状态执行补偿清理，同时正确识别并继续追踪会话恢复（Restore Session）的打开标签页。

---

## 3. 可行性总结

全部核心需求均可在 **零第三方依赖、零 `host_permissions`、严守登录状态保留与 Fail-Closed 原则** 的前提下，基于 Chrome Extension Manifest V3 标准官方 API 可靠实现。具备进入 Phase 1 开发的全部条件。
