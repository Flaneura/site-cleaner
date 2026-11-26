# Changelog

本项目的所有版本变更均记录于此文件。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本（SemVer）。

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
