# AGENTS.md — AI Agent 开发规范与项目约束

本文档定义 Site Cleaner 项目的硬性架构边界、安全红线与工程规范。任何参与本项目的 AI Agent 或开发者在修改代码前必须严格遵守。

---

## 1. 安全红线（绝对禁止事项）

1. **严禁删除登录与站点存储数据**  
   在任何模式下，严禁主动删除或提供开关删除以下数据类型：
   - `cookies`（含持久化 Cookies 与 Session Cookies）
   - `localStorage` / `sessionStorage`
   - `indexedDB`
   - `cacheStorage`（Service Worker Cache API）
   - `serviceWorkers`
   - `webSQL` / `fileSystems`
   - `passwords` / `formData`（自动填充）
   - `downloads` / `bookmarks`
2. **严禁调用全局清理 API**  
   代码中严禁调用以下会导致非目标网站数据丢失的 API：
   - `chrome.history.deleteAll()`
   - `chrome.history.deleteRange()`
   - `chrome.browsingData.removeHistory()`
   - `chrome.browsingData.removeCache()`
   - 不带非空 `origins` 过滤器的 `chrome.browsingData.remove()`
3. **Fail-Closed 失败闭合原则**  
   - 当域名解析失败、规则校验不通过或目标 `origins` 数组为空时，必须**立即中止对应删除步骤**，绝不允许扩大删除范围或降级为全量清理。
   - 当单个 API 调用抛错时，记录错误状态并隔离故障，不得影响浏览器全局数据。
4. **隐私与网络隔离**  
   - 严禁发起任何外部 HTTP/WebSocket 请求，严禁引入外部 CDN 脚本、字体或样式，严禁加入任何遥测或统计代码。
   - 严禁申请 `<all_urls>`、`*://*/*` 等非必要的 `host_permissions`，严禁注入 Content Script 读取网页 DOM 或读取 Cookie 内容。
   - 清理日志严禁记录完整 URL、URL 查询参数（Query String）、锚点或网页标题。

---

## 2. 域名与 Origin 匹配规范

1. **禁止模糊字符串匹配**  
   严禁使用 `url.includes(domain)`、未锚定的正则表达式或简单前缀/后缀比较来判断域名归属。
2. **标准 URL 解析与规范化**  
   - 所有用户输入（域名或完整 URL）必须经过标准 `URL` 解析器转换为小写 ASCII（Punycode）`hostname`，剔除首尾点号、路径、查询参数与端口；拒绝 IPv4/IPv6 非法格式、内网协议之外的浏览器内部协议（如 `chrome:`、`about:`、`file:`、`javascript:`、`data:`）。
   - 精确匹配模式（`includeSubdomains === false`）：仅当 `targetHostname === ruleDomain` 时匹配。
   - 包含子域名模式（`includeSubdomains === true`）：仅当 `targetHostname === ruleDomain || targetHostname.endsWith('.' + ruleDomain)` 时匹配（确保 `badexample.com` 绝不匹配 `example.com`）。
3. **Origin 校验规范**  
   传给 `chrome.browsingData.remove({ origins }, { cache: true })` 的每个元素必须满足：
   - 可被 `new URL(origin)` 正常解析；
   - `protocol` 严格为 `'http:'` 或 `'https:'`；
   - `parsed.origin === origin`（标准 `scheme://host[:port]` 格式，无尾部斜杠或路径）；
   - `parsed.hostname` 严格通过目标规则匹配校验。

---

## 3. 技术栈与代码规范

- **架构选型**：Chrome Extension Manifest V3 + 原生 JavaScript ES Modules + 原生 HTML5 / CSS3。
- **零运行时外部依赖**：不引入 React、Vue、Tailwind 构建链或第三方打包框架，保证扩展目录可直接通过 Chrome 开发者模式 `Load unpacked` 加载并审计。
- **Service Worker 无状态韧性**：不得假设后台全局变量常驻内存；所有跨事件状态（规则、已观测 Origin、打开标签页映射、待执行清理任务、会话启动标记）必须持久化在 `chrome.storage.local` 或 `chrome.storage.session`，并通过串行写锁避免竞态覆盖。
- **真实浏览器测试要求**：修改核心清理或状态机逻辑后，必须同时运行 Node 单元测试与独立临时 Profile（`--user-data-dir`）下的真实 Chrome 测试，严禁触碰宿主机用户的默认 Chrome Profile。
- **阶段交付纪律**：严格按 `ROADMAP.md` 顺序推进；每完成一个阶段，同步更新 `ROADMAP.md` 与 `CHANGELOG.md` 并创建清晰的 Git Commit。
