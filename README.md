# Site Cleaner

**简体中文** · [English](./README.en.md)

轻量、安全、零外部依赖的 Chrome 浏览器扩展（Manifest V3），用于**自动或手动清理指定网站的浏览历史（Browsing History）与 HTTP 缓存（HTTP Cache）**，同时完整保留 Cookie、LocalStorage、IndexedDB 等登录凭证与站点存储状态。

当前版本：**v0.1.1**

---

## 核心原则

1. **只清理白名单规则网站**：仅处理用户主动添加并启用的网站规则，绝不触碰其他网站数据，不提供全浏览器清理功能。
2. **保留登录状态与站点存储**：绝不主动删除 Cookies、Session Cookies、LocalStorage、SessionStorage、IndexedDB、CacheStorage、Service Workers、WebSQL、保存的密码、自动填充、下载记录与书签。
3. **严格域名与 Origin 校验（Fail-Closed）**：基于标准 URL 解析进行严格的 `hostname` 与 `origin` 校验，禁止使用模糊字符串包含匹配；一旦无法确认目标范围，立即中止清理而非扩大删除范围。
4. **100% 本地运行**：无后端、无外部网络请求、无遥测统计、无第三方运行时依赖、不申请 `<all_urls>` 主机权限。

> **关于登录状态的说明**：本扩展不会删除任何 Cookie、令牌存储（LocalStorage / SessionStorage / IndexedDB）或浏览器保存的密码，从而尽可能保留现有登录状态、身份认证令牌、网站设置及用户偏好。但**网站服务端自身的会话过期机制（如服务端 Session 超时、短期 Token 过期、风控重验等）不受本扩展控制，因此不能保证所有网站的登录状态永久有效**。

---

## 功能特性

### 1. 网站规则管理
- 手动输入域名或完整 URL（自动提取并规范化为标准小写 ASCII / Punycode 域名）。
- 在 Popup 中一键添加当前活动标签页所在网站。
- 支持编辑、删除、单独启用或停用每条网站规则。
- 每条规则独立控制：
  - **包含子域名**（默认关闭：仅精确匹配 `example.com`；开启后匹配 `example.com` 及 `*.example.com`，不匹配 `badexample.com`；不允许对公共后缀（含共享托管后缀）开启）。
  - **清理浏览历史（History）**（默认开启）。
  - **清理 HTTP 缓存（HTTP Cache）**（默认开启）。

### 2. 自动清理模式
- **模式 A：关闭网站最后一个标签页时清理（默认开启）**  
  跨所有 Chrome 窗口检测，仅当匹配该规则的最后一个标签页关闭后才触发清理；若其他标签页或窗口仍打开该网站，暂不清理。
- **模式 B：离开指定网站时清理（默认关闭，可独立开启）**  
  当当前标签页从规则网站导航至非匹配域名，且其他窗口／标签页均未打开该规则网站时自动清理。
- **模式 C：浏览器关闭与重新启动时清理（默认开启）**  
  在最后一个 Chrome 窗口关闭时尽力立即执行清理，同时将待清理任务及会话访问状态持久化到 `chrome.storage.local`。若因浏览器退出、崩溃、强制结束或 Manifest V3 Service Worker 挂起导致异步清理未完成，将在下次 Chrome 启动时自动执行补偿清理，并正确兼容会话标签页恢复。

### 3. 手动清理
- **立即清理当前网站**：若当前网站已配置规则则按规则清理；若尚未配置规则，弹窗明确提示确认清理范围（History / HTTP Cache / 子域名选项）后仅针对该网站执行一次性清理。
- **立即清理指定规则**：在设置页针对单条规则立即触发清理。
- **立即清理全部已配置网站**：仅遍历已配置的网站规则执行清理（绝不执行全量浏览器数据清理）。

### 4. 设置、脱敏日志与国际化
- 支持 **中文 / English** 双语切换（默认跟随系统语言，可手动指定）。
- 支持 **浅色 / 深色 / 跟随系统** 主题模式。
- 提供脱敏清理日志（最多保留 100 条，仅记录时间、规则域名、触发原因、删除历史 URL 条数、缓存 API 状态与结果；不保存完整 URL、查询参数或网页标题），支持清空日志和最近摘要；关闭日志后不再保存这两类记录。
- 支持配置规则 **JSON 导入／导出**（仅包含规则与偏好设置，不含任何历史记录或敏感数据）。

---

## 安装与使用方法

### 方式一：加载项目源码目录（开发者模式）
1. 打开 Chrome 浏览器，访问 `chrome://extensions/`。
2. 打开右上角的 **开发者模式（Developer mode）** 开关。
3. 点击左上角 **加载已解压的扩展程序（Load unpacked）**。
4. 选择本项目下的 `extension` 目录（或运行 `npm run pack` 后解压 `dist/SiteCleaner-v0.1.1.zip` 得到的目录）。
5. 将工具栏中的 **Site Cleaner** 图标固定到地址栏旁即可使用。

### 日常使用
1. **快速添加当前网站**：浏览目标网站时点击工具栏 Site Cleaner 图标，点击「添加当前网站」。
2. **自定义规则与自动模式**：点击 Popup 底部的「管理设置」打开设置页，配置子域名开关、自动清理模式（A / B / C）、日志开关或导入／导出规则。
3. **全局暂停**：在 Popup 顶部切换全局开关，暂停期间所有自动清理（含启动补偿清理）均不会执行。

---

## 数据安全与已知技术限制

1. **HTTP Cache 与 CacheStorage 的严格区分**  
   本扩展仅调用 `chrome.browsingData.remove({ origins }, { cache: true })` 清理浏览器标准网络层 **HTTP Cache**，绝不清理 `cacheStorage`（Service Worker Cache API），避免破坏渐进式 Web 应用（PWA）离线数据或站点应用状态。
2. **已知访问 Origin 追踪与未知 Origin 限制**  
   `chrome.browsingData.remove` 的 `origins` 过滤按精确的 `scheme://host[:port]` 生效（区分 `http://` 与 `https://`、子域名及非标准端口）。本扩展通过标签页事件与历史记录自动维护规则对应的实际访问 Origin 列表；若某规则尚无任何已知访问 Origin（例如从未访问过且无历史记录），为遵循 Fail-Closed 原则，扩展会跳过空的缓存清理调用，绝不降级为全局缓存清理。
3. **第三方 CDN 与跨站子资源缓存限制**  
   当目标网站（如 `https://example.com`）加载托管在第三方独立域名（如 `https://cdn.other-provider.net`）上的静态资源时，若未将该第三方域名单独加入规则，扩展不会跨域名删除第三方 Origin 的数据；而在 Chrome 启用 HTTP 缓存分区（Cache Partitioning / Network Isolation Key）的架构下，顶层站点关联的缓存清理行为以 Chromium 底层 `browsingData` 实现为准。
4. **浏览器关闭瞬间的生命周期限制**  
   在 Manifest V3 架构下，操作系统强制退出（如 `kill -9`）或 macOS `Cmd+Q` 退出浏览器时，Chrome 不保证后台 Service Worker 能跑完所有异步清理 API。因此模式 C 采用「关闭时尽力执行 + 持久化任务队列 + 下次启动自动补偿」的双保险设计。
5. **Chrome 历史同步**

   扩展不上传日志或规则；但如果已开启 Chrome 历史同步，Chrome 删除的历史记录可能同步到其他设备。要限制影响范围，建议先在独立且未开启历史同步的配置中试用。详见 [Google Chrome 帮助](https://support.google.com/chrome/answer/95589)。
6. **规则变更与升级**

   改动规则范围、清理项或启用状态会废弃该规则之前的补偿记录。升级时，没有规则版本标记的旧任务不会执行；新任务按当前规则重新记录。
7. **系统内置页面不可清理**

   `chrome://`、`chrome-extension://`、`edge://`、`about:`、`file://` 等非 HTTP(S) 页面不属于网站域名范畴，不支持添加规则或执行清理。

---

## 目录结构

```text
SiteCleaner/
├── .github/workflows/      # GitHub Actions 自动化测试与打包校验工作流
├── extension/              # 可直接在 Chrome 开发者模式加载的扩展根目录
│   ├── manifest.json       # Manifest V3 配置文件
│   ├── icons/              # 扩展图标资源
│   ├── core/               # 域名解析、规则匹配、存储层、清理引擎、国际化等核心模块
│   ├── background/         # Service Worker 事件监听、任务调度与启动补偿状态机
│   ├── popup/              # 工具栏弹窗界面
│   └── options/            # 设置管理、日志查看与导入导出页面
├── tests/                  # 单元测试、安全审计测试与真实 Chrome 集成测试脚本
├── scripts/                # 打包与图标构建辅助脚本
├── docs/                   # 官方 API 可行性验证、安全审计报告与测试报告
├── LICENSE
├── README.md               # 默认中文说明
├── README.en.md            # English README
├── ROADMAP.md
├── CHANGELOG.md
├── AGENTS.md
└── PRIVACY.md
```

---

## 开发与测试

本项目运行时零第三方依赖，自动化测试使用 Node.js 内置 `node:test` 运行器：

```bash
# 运行核心逻辑单元测试与静态安全审计
npm test

# 运行真实 Chrome 独立 Profile 端到端验证
npm run test:e2e

# 构建可分发的扩展压缩包（输出至 dist/SiteCleaner-v0.1.1.zip）
npm run pack
```

---

## 相关文档

- [隐私政策与权限说明 (PRIVACY.md)](./PRIVACY.md)
- [安全及权限审计报告 (docs/SECURITY_AUDIT.md)](./docs/SECURITY_AUDIT.md)
- [测试验证报告 (docs/TEST_REPORT.md)](./docs/TEST_REPORT.md)
- [已知技术限制说明 (docs/KNOWN_LIMITATIONS.md)](./docs/KNOWN_LIMITATIONS.md)
- [版本变更记录 (CHANGELOG.md)](./CHANGELOG.md)
- [开发路线图 (ROADMAP.md)](./ROADMAP.md)

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。随扩展离线分发的 [Public Suffix List 数据](./extension/core/public-suffix-data.js) 使用 [MPL-2.0](https://mozilla.org/MPL/2.0/)，包含 ICANN 和 PRIVATE 条目；数据同步只在开发时通过 `scripts/update-public-suffix-data.mjs` 从官方快照生成，扩展不会联网更新。
