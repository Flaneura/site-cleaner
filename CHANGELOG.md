# Changelog

本项目的所有版本变更均记录于此文件。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本（SemVer）。

## [Unreleased]

## [0.1.2] - 待验收

- 自动任务执行前重新核验对应模式与活动标签页；启动恢复保留原触发原因。
- 历史清理增加有界验证，无法确认完整性时不报告成功，保留部分执行计数。
- 严格校验导入配置版本和布尔字段，限制文件及累计规则数量；导入与父域清理增加确认。
- 后台消息仅接受本扩展 Popup/Options，手动操作绑定规则版本；减少暂停、停用和仅历史清理规则的追踪。
- 新增安全回归测试；正式发布需重新运行真实 Chrome E2E。

### Security & Privacy
- 禁止对公共后缀开启子域名清理；添加、编辑、导入和执行使用同一份离线校验。
- 给待办和会话追踪绑定规则版本，避免规则改动后套用旧任务。升级时跳过无法验证的旧待办。
- 日志只记录预定义错误码；关闭日志不再保留最近摘要，并明确 Chrome 历史同步的影响。

### Fixed
- 仅在最后一个窗口关闭时触发模式 C；无法确认窗口状态时不执行。
- 无已知 Origin 时明确报告「缓存未清理」，不计作清理成功。

## [0.1.1] - 2026-11-27

### Security & Privacy
- **标签页追踪最小化（`core/coordinator.js`）**：从 `sc_tab_state` 中移除完整 `url` 字段，且仅对匹配已配置规则的站点记录 `hostname` 与 `origin`，杜绝非规则网站或 URL 查询参数落盘。
- **跨上下文存储互斥（`core/storage.js`、`background/service-worker.js`）**：升级 `withStorageLock` 优先使用浏览器原生 Web Locks API（`navigator.locks.request`），消除 Popup、Options 与后台 Service Worker 并发修改规则或状态时的覆盖竞态；`checkAndMarkBrowserSessionBoot` 与 `onInstalled` 全部纳入锁保护。

### Fixed
- **启动补偿与失败重试状态机（`core/coordinator.js`）**：在全新会话启动的同一存储事务内原子写入待补偿 `pendingTasks`，消除中途退出的任务丢失窗口；为失败任务增加最大重试次数上限（3 次），防止 API 异常导致无限唤醒重试；串行化 `runtime.onStartup` 重入调用。
- **加载态标签页追踪与并发增量清理（`core/coordinator.js`、`core/cleaner.js`）**：补齐 `handleTabUpdated` 对 `tab.pendingUrl` 的读取并保护空 `loading` 事件；支持并发清理期间新产生同域访问记录的尾盘补扫；对仅开启缓存清理（`cleanHistory: false`）的规则限制历史扫描页数以提升大历史库性能。
- **设置页与弹窗状态反馈（`options/options.js`、`popup/popup.js`、`core/i18n.js`）**：修复设置页单条及批量手动清理在 `partial` / `failed` 时误报成功提示的问题；过滤并防抖 `options.js` 的 `storage.onChanged` 监听并保持键盘焦点；优化 Popup 对已停用规则及父域子域规则的状态提示与配置预填；导入失败时展示具体无效域名。

### Added & Changed
- **IPv6 与本地端口支持（`core/domain.js`、`core/storage.js`）**：支持标准 IPv6 字面量（如 `[::1]`、`::1`）规范化与匹配（严禁伪子域匹配），并在输入不带协议的 `host:port` 时自动记录初始 HTTP/HTTPS Origin 及提示端口生效范围。
- **无障碍（a11y）与多语言细节**：动态同步 `<html lang>` 属性，新增开关与按钮 `:focus-visible` 键盘焦点环、编辑弹窗 `Esc` 关闭与焦点归还、表格复选框 `aria-label` 及提示条自动收起。
- **工程化与测试（`scripts/package-extension.mjs`、`tests/`）**：改用纯 Node.js 跨平台 ZIP 构建器将发布包输出至 `dist/`（不再将二进制 zip 纳入 Git 跟踪），增加三端版本号一致性校验，E2E 脚本默认不污染跟踪报告文件，并新增多语言词条对齐与 UI 状态映射单元测试。

## [0.1.0] - 2026-11-26

### Phase 6 - 发布 v0.1.0 与可安装扩展包构建
- 新增打包脚本 `scripts/package-extension.mjs`，构建可直接解压通过 Chrome 开发者模式加载的发布包 `SiteCleaner-v0.1.0.zip`。
- 新增已知技术限制专章文档 `docs/KNOWN_LIMITATIONS.md`，完成全部交付文档核查并打上 `v0.1.0` 版本标签。

### Phase 5 - 安全审计、自动化测试与真实 Chrome 端到端验证
- 新增静态安全与权限审计测试 `tests/security/security-audit.test.mjs`，验证最小权限、零 `host_permissions`、零外部请求及禁用清理 API 零引用，输出 `docs/SECURITY_AUDIT.md`。
- 新增真实 Chrome 端到端验收测试套件 `tests/e2e/run-chrome-e2e.mjs`（使用独立临时 Profile 与本地多域名测试服务），100% 通过全部 15 项必测验收指标（含 HTTP Cache 精确刷新验证、Cookie/LocalStorage/IndexedDB 登录保留、跨窗口标签页、Service Worker 终止唤醒恢复、正常退出与 `SIGKILL` 强退重启补偿），输出 `docs/TEST_REPORT.md` 与 `docs/e2e-results.json`。

### Phase 4 - 设置页面、清理日志、导入导出与国际化
- 实现 `options/options.html`、`options.css`、`options.js`：提供完整的网站规则管理表格（域名、启用、子域名、History、Cache、最近清理时间、立即清理、编辑弹窗、删除）及「立即清理全部已配置网站」入口。
- 实现自动清理模式（模式 A / B / C）配置、脱敏日志查看／清空／停用面板及配置 JSON 合并导入／覆盖导入／导出。
- 完善中英文（简体中文 / English / 跟随浏览器）及浅色／深色／跟随系统主题实时响应与存储变更自动刷新。

### Phase 3 - 自动清理状态机、任务持久化与启动补偿机制
- 实现 `core/coordinator.js` 与 `background/service-worker.js`：完整支持模式 A（关闭最后匹配标签页清理）、模式 B（导航离开站点清理）与模式 C（窗口关闭尽力清理 + 下次启动自动补偿）。
- 引入 `chrome.storage.session` 新会话识别机制，准确区分同一会话内 Service Worker 空闲唤醒与浏览器崩溃／强退重启，正确兼容会话恢复标签页。
- 实现单规则并发清理去重合并、手动清理消息路由及全局暂停严格拦截。

### Phase 2 - History 与 HTTP Cache 精确清理引擎
- 实现 `core/cleaner.js`：采用 `startTime: 0` 与 `endTime` 分页游标全量检索匹配历史记录并逐条调用 `chrome.history.deleteUrl()`，突破默认 24 小时及 100 条查询限制。
- 实现精确 Origin 聚合与校验：自动区分 `http:` / `https:`、子域名及自定义端口，仅向 `chrome.browsingData.remove({ origins }, { cache: true })` 传递已验证非空 Origin。
- 落实 Fail-Closed 保护：空 Origin 自动跳过缓存删除，API 异常时隔离错误并报告 `partial` / `failed` 状态，绝不降级为全局清理。

### Phase 1 - 域名规则管理、存储层与基础 Popup UI
- 实现 `core/domain.js`：支持标准域名、URL、端口、路径、IDN Punycode 自动转换及严格的 `hostname` / `origin` 边界校验，杜绝字符串包含误匹配与 IPv4 后缀伪子域误判。
- 实现 `core/storage.js`：基于 `chrome.storage.local` 提供串行写锁保护的规则增删改查、已访问 Origin 记录、脱敏日志（上限 100 条）与配置导入导出能力。
- 实现 `core/i18n.js`、零外部依赖 PNG 图标生成脚本、Manifest V3 配置及支持浅色/深色模式与双语切换的 Popup 界面（含未配置网站手动清理范围二次确认）。

### Phase 0 - 项目初始化与 API 可行性验证
- 初始化独立项目仓库 `SiteCleaner` 与基础目录规范。
- 新增项目核心文档：`README.md`、`ROADMAP.md`、`CHANGELOG.md`、`AGENTS.md`、`PRIVACY.md`、`.gitignore`。
- 完成 Chrome Extension Manifest V3 官方 API 可行性核查（`docs/API_FEASIBILITY.md`），确认 `browsingData`、`history`、`tabs`、`storage.local` / `storage.session` 及 Service Worker 生命周期方案。
