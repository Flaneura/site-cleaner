# 安全及权限审计报告 (SECURITY_AUDIT.md)

审计日期：2026-11-27  
审计版本：Site Cleaner v0.1.1  
审计范围：`extension/` 目录下全部 Manifest、JavaScript、HTML、CSS 及静态资源文件

---

## 1. 权限最小化审计结论

对 `extension/manifest.json` 的逐项核查结果如下：

| 配置项 | 实际声明值 | 审计结论 |
| :--- | :--- | :--- |
| `manifest_version` | `3` | 符合最新 Chrome Manifest V3 安全架构 |
| `permissions` | `["storage", "history", "browsingData", "tabs"]` | **通过**：仅包含完成核心功能必需的 4 项基础 API 权限 |
| `host_permissions` | 未声明（无） | **通过**：零主机权限，无法向任何网页注入脚本或拦截网络流量 |
| `optional_host_permissions` | 未声明（无） | **通过** |
| `content_scripts` | 未声明（无） | **通过**：不读取任何网站页面 DOM、表单或页面上下文 |
| `cookies` 权限 | 未声明（无） | **通过**：无法读取、修改或窃取任何网站的 Cookie 凭证 |
| `externally_connectable` | 未声明（无） | **通过**：外部网页无法向扩展发送指令 |
| `web_accessible_resources` | 未声明（无） | **通过**：降低指纹识别与跨站探测风险 |

---

## 2. 数据删除安全边界审计（保留登录状态验证）

经自动化静态扫描（`tests/security/security-audit.test.mjs`）及人工逐行代码审查：

1. **禁止调用的高危 API 零引用**：
   - 未出现 `chrome.history.deleteAll`
   - 未出现 `chrome.history.deleteRange`
   - 未出现 `chrome.browsingData.removeHistory`
   - 未出现全局 `chrome.browsingData.removeCache`
   - 未出现 `removeCookies`、`removeLocalStorage`、`removeIndexedDB`、`removePasswords`、`removeFormData`、`removeCacheStorage`、`removeServiceWorkers`
2. **`DataTypeSet` 严格只读冻结**：
   - 在 `extension/core/cleaner.js` 中，传给 `chrome.browsingData.remove(removalOptions, dataToRemove)` 的第二个参数使用 `Object.freeze({ cache: true })`，并在调用前执行运行时断言 `Object.keys(dataToRemove).length === 1 && dataToRemove.cache === true`。
   - 任何情况下均不会删除 Cookies、Session Cookies、LocalStorage、SessionStorage、IndexedDB、CacheStorage、Service Workers、WebSQL、保存的密码、自动填充、下载记录或书签，界面中也未提供删除上述数据的任何入口。
3. **Fail-Closed（失败闭合）机制验证**：
   - 当规则对象缺失、域名校验不合法或 `origins` 数组为空时，`cleanHttpCacheForRule()` 直接中止调用并返回 `skipped_no_origins` 或 `failed`，绝不以空过滤条件调用 `chrome.browsingData.remove()`。
   - 当 `chrome.browsingData.remove` 或 `chrome.history.deleteUrl` 抛出异常时，错误被捕获隔离，绝不回退为全局清理。

---

## 3. 域名与 Origin 匹配安全性审计

1. **杜绝字符串模糊匹配**：
   - `extension/core/domain.js` 使用标准 `new URL()` 解析器提取 `protocol`、`hostname` 与 `origin`，自动完成大写转小写、国际化域名（IDN）Punycode 转换及标准 IPv6 字面量（如 `[::1]`）规范化。
   - 精确模式仅允许 `host === ruleDomain`；子域名模式仅允许 `host === ruleDomain || host.endsWith('.' + ruleDomain)`，并对 IPv4 与 IPv6 地址显式禁用后缀子域匹配。
   - 相似域名（如 `badexample.com`、`example.com.evil.org`）及搜索链接参数（如 `https://google.com/search?q=example.com`）均不会误匹配。
2. **Origin 严格归一化校验**：
   - `validateOriginForRule()` 强制要求 `http:` 或 `https:` 协议、无用户名密码、`parsed.origin === originStr`（无路径、无尾部斜杠）且主机名匹配目标规则。

---

## 4. 网络隔离、CSP 与隐私脱敏审计

1. **100% 本地离线运行**：
   - 全量代码零 `fetch()`、零 `XMLHttpRequest`、零 `WebSocket`、零 `navigator.sendBeacon`，无任何外部 CDN 字体、样式或脚本引用。
   - 无第三方 npm 运行时依赖，杜绝供应链投毒风险。
2. **严格 CSP 与防 XSS 设计**：
   - HTML 页面无任何内联 `<script>` 块或 `on*=` 事件属性；动态表格渲染统一使用 `document.createElement` 与 `textContent`，防止恶意输入触发 DOM XSS。
3. **会话状态、日志与导出数据脱敏**：
   - `sc_tab_state` 仅对匹配已配置规则的标签页记录 `hostname` 与 `scheme://host[:port]` 级 `origin`，不记录任何未配置网站且绝不落盘完整 URL、路径或查询参数；跨上下文读写通过原生 Web Locks API（`navigator.locks`）互斥保护。
   - `sanitizeLogEntry()` 白名单过滤字段，仅保留时间戳、规范化域名、触发类型、删除历史条数、缓存 API 状态、结果状态与截断错误信息，不记录完整 URL、查询字符串或网页标题。
   - `exportConfiguration()` 仅导出 `settings` 与 `rules` 配置项，不含任何访问记录或已观测 Origin。
