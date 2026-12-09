# Site Cleaner 开发路线图 (ROADMAP)

## 开发版本：v0.1.2（安全与可靠性修复，待验收）

### Phase 6.2：安全与可靠性
- [x] 自动删除前复核模式和活动标签页；保留待办原始触发原因。
- [x] 有界历史验证、导入校验、删除范围确认与消息来源校验。
- [ ] 最新提交真实 Chrome E2E 验收与正式发布。

### Phase 6.1：v0.1.1 全量代码审计修复与质量加固
- [x] **隐私存储严格最小化**：移除 `sc_tab_state` 中未使用的完整 `url` 字段，且仅追踪已配置规则的网站标签页，彻底对齐 `PRIVACY.md`
- [x] **跨上下文并发互斥锁**：引入原生 Web Locks API（`navigator.locks`）串行化 Service Worker、Popup 与 Options 对 `chrome.storage` 的读写操作
- [x] **状态机与清理引擎加固**：修复启动补偿清表与入队原子性、为 `pendingTasks` 增加重试上限防死循环、修复 `tabs.onUpdated` 的 `pendingUrl` 追踪、支持并发中途增量历史清扫，并限制仅清缓存规则的历史扫描页数
- [x] **交互体验、IPv6 与无障碍完善**：支持标准 IPv6 字面量（如 `[::1]`）与带端口输入初始 Origin 记录；修复设置页手动清理失败状态提示与 `storage.onChanged` 防抖焦点保持；补齐键盘焦点环、弹窗 `Esc` 关闭与 ARIA 标签
- [x] **跨平台构建与测试覆盖**：实现零外部二进制依赖的纯 Node 跨平台 ZIP 打包器（输出至 `dist/`）并新增多语言词条与 UI 反馈单元测试

### Phase 0：项目初始化、Git、文档、官方 API 可行性验证
- [x] 创建独立项目目录 `SiteCleaner` 并初始化 Git 仓库
- [x] 编写 `README.md`、`ROADMAP.md`、`CHANGELOG.md`、`AGENTS.md`、`PRIVACY.md`、`.gitignore`
- [x] 核对 Chrome Manifest V3 最新官方文档（`browsingData`、`history`、`tabs`、`storage`、Service Worker 生命周期）并输出可行性验证报告 `docs/API_FEASIBILITY.md`

### Phase 1：域名规则管理、数据存储、基础 Popup UI
- [x] 实现 URL/域名规范化（Punycode 转换、协议/端口校验）与严格 `hostname` 匹配模块
- [x] 实现基于 `chrome.storage.local` 的并发安全存储层（规则 CRUD、全局配置、状态序列化锁）
- [x] 构建 Manifest V3 骨架、扩展图标及支持中英文与浅色/深色模式的基础 Popup 页面

### Phase 2：History 和 Cache 精确清理引擎
- [x] 实现基于 `chrome.history.search()` 分页游标与 `chrome.history.deleteUrl()` 的全量精确历史清理器
- [x] 实现已访问匹配 Origin 追踪器与基于 `chrome.browsingData.remove({ origins }, { cache: true })` 的 HTTP Cache 清理器
- [x] 落实 Fail-Closed 保护机制（空 Origin 拦截、严禁全局清理 API、错误隔离与部分完成状态报告）

### Phase 3：自动清理、事件监听、持久化任务及启动补偿机制
- [x] 实现跨窗口标签页状态持久化追踪（兼容 Service Worker 30 秒空闲休眠与唤醒恢复）
- [x] 实现模式 A（关闭网站最后一个标签页自动清理）与模式 B（离开指定网站自动清理）
- [x] 实现模式 C（窗口关闭尽力清理 + `pendingTasks` / `sessionDirtyRules` 持久化 + `chrome.storage.session` 新会话检测与启动补偿清理，兼容崩溃、强退与标签页恢复）
- [x] 实现并发锁、重复事件合并与全局暂停拦截

### Phase 4：设置页面、日志、配置导入导出、国际化
- [x] 实现完整的 Settings（Options）页面：规则管理表格（增删改查、子域名/History/Cache 开关、单条立即清理）
- [x] 实现全局自动清理模式配置、脱敏清理日志（上限 100 条、清空日志、日志开关）
- [x] 实现安全的配置 JSON 导入与导出（严格 Schema 校验，仅含规则与设置）
- [x] 完善 Popup 与 Settings 的中英文双语切换及浅色／深色主题体验

### Phase 5：安全审计、自动化测试、真实 Chrome 测试
- [x] 编写域名匹配、Origin 校验、规则存储、配置导入导出、任务去重与状态机的自动化单元测试
- [x] 执行静态代码与权限安全审计（验证禁用 API 零引用、最小权限、零外部请求）
- [x] 使用独立临时 Chrome Profile 与本地测试站点执行全部 15 项验收测试（验证历史删除、HTTP Cache 清理、Cookie/LocalStorage/IndexedDB 完整保留、多窗口、强退补偿、SW 重启恢复等）

### Phase 6：发布 v0.1.0，生成可安装的 ZIP 包及使用文档
- [x] 汇总安全审计报告、真实浏览器测试报告与已知技术限制文档
- [x] 构建可直接安装的 `SiteCleaner-v0.1.0.zip` 发布包并校验完整性
- [x] 完成 v0.1.0 最终文档核对与版本发布提交

---

## v0.1.x 安全维护

- [x] 启动待办绑定规则版本；公共后缀规则默认拒绝扩大清理范围。
- [x] 多窗口触发、无 Origin 结果和隐私日志边界改进。
- [ ] 合入前完成独立 Chrome 配置下的端到端验证。

## 后续版本规划（v0.2.0+ 展望）

- **v0.2.0**：支持为不同规则单独配置延迟清理倒计时（例如关闭最后一个标签页 N 秒后再清理，防止误关标签页立即清理缓存）。
- **v0.3.0**：支持规则分组标签、批量启用／停用与搜索筛选（面向管理上百条站点规则的重度用户）。
- **v0.4.0**：提供可选的快捷键（`chrome.commands`）触发「立即清理当前网站」。
