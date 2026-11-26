# 已知技术限制说明 (KNOWN_LIMITATIONS.md)

适用版本：Site Cleaner v0.1.0

为遵守诚实透明与最小权限原则，以下列出受限于 Chrome 浏览器底层架构及官方扩展 API 边界的真实技术限制：

---

## 1. 网站自身的服务端会话过期机制
Site Cleaner 严格保留所有网站的 Cookies、Session Cookies、LocalStorage、SessionStorage、IndexedDB、CacheStorage、Service Workers 与浏览器保存的密码，绝不主动删除登录凭证。  
但如果目标网站自身设置了短期服务端 Session 超时、单次有效风控 Token、IP 变动校验或要求定时刷新心跳，则网站服务端自身的登出行为不受本扩展控制，无法保证所有网站的登录态永久有效。

## 2. 第三方独立域名 CDN 缓存与跨站子资源
`chrome.browsingData.remove({ origins }, { cache: true })` 基于目标规则对应的 `scheme://host[:port]` Origin 进行清理：
- 若网站 `https://example.com` 引用了托管在第三方独立域名（如 `https://cdn.static-provider.net`）上的图片或脚本，且用户未将 `cdn.static-provider.net` 添加到规则列表，本扩展不会跨域名清理第三方 Origin。
- 在现代 Chromium 启用网络隔离键与 HTTP 缓存分区（Cache Partitioning / Network Isolation Key）机制下，关联到特定顶层站点的分区缓存清理范围完全遵循 Chromium 内核对 `browsingData.remove({ origins })` 的原生实现。

## 3. 未观测到的历史未知 Origin 限制
Chrome Browsing Data API 要求 `origins` 必须精确包含协议（`http://` 或 `https://`）、主机名（含具体子域名）与非标准端口（如 `:8080`）。  
本扩展通过实时监听标签页导航（`chrome.tabs`）与扫描匹配历史记录（`chrome.history`）自动收集真实访问过的 Origin。若某个规则网站是在安装本扩展之前且在浏览器无痕／禁用历史模式下访问、在当前会话中也从未打开过，导致没有任何已知 Origin 记录，则出于 **Fail-Closed（失败闭合）** 安全原则，扩展会跳过空的缓存删除调用（状态标记为「无已知访问 Origin」），绝不降级为全浏览器缓存清理。

## 4. 浏览器退出瞬间的异步生命周期限制
在 Chrome Manifest V3 架构下，后台由非持久化的 Service Worker 驱动：
- 当用户通过操作系统整体退出浏览器（如 macOS `Cmd+Q`、Windows 任务栏关闭全部窗口）或遇到进程崩溃／强制终止（`SIGKILL`）时，Chrome 主进程可能立即销毁渲染与扩展进程，无法保证退出瞬间所有异步 `history` / `browsingData` 调用在退出前执行完毕。
- 因此本扩展的模式 C 采用 **「窗口关闭时尽力立即执行 + 本地持久化待办队列 + 下次启动 Chrome 时自动补偿清理」** 机制：极端退出场景下残留的数据会在下一次打开 Chrome 时第一时间自动清理完成。

## 5. Cache 清理大小统计限制
`chrome.browsingData.remove()` 官方 API 在清理完成后仅返回成功或异常回调，不返回释放的字节大小或缓存条目数。为避免误导用户，清理日志如实记录缓存 API 的执行状态（如 `已清理`、`无已知访问 Origin`、`未启用`、`执行失败`），不伪造或估算释放空间数值。

## 6. 活动标签页内存缓存（Renderer In-Memory Cache）
当用户对**当前仍处于打开状态**的标签页点击「立即清理当前网站」时，`chrome.browsingData.remove({ origins }, { cache: true })` 会清除浏览器网络栈／磁盘层的 HTTP Cache；但当前已加载页面渲染进程内存中的图像／脚本解码缓存（Memory Cache）可能在该标签页关闭或硬刷新（`Cmd+Shift+R` / `Ctrl+F5`）后才彻底释放。而在模式 A / B / C（关闭标签页或离开站点后触发）下则不存在活动页面占用问题。
