# 测试验证报告 (TEST_REPORT.md)

测试日期：2026-11-27  
测试版本：Site Cleaner v0.1.1  
真实浏览器测试环境：Google Chrome 158.0.8127.37（macOS，独立临时 `--user-data-dir` 隔离 Profile，零触碰宿主机主浏览器配置）

---

## 1. 测试套件总览

| 测试层级 | 执行命令 | 用例数 | 通过数 | 结果 |
| :--- | :--- | :---: | :---: | :---: |
| 核心逻辑、IPv6、隐私脱敏、重试上限与国际化单元测试 | `node --test tests/unit/*.test.mjs` | 18 | 18 | 全部通过 |
| 静态安全与权限合规审计测试 | `node --test tests/security/*.test.mjs` | 3 | 3 | 全部通过 |
| 真实 Chrome 浏览器端到端验收测试 | `node tests/e2e/run-chrome-e2e.mjs` | 15 (+2 附加项) | 15 (+2) | 全部通过 |

---

## 2. 15 项必测验收标准真实 Chrome 验证明细

以下全部测试均在独立临时 Chrome Profile 与本地多域名测试服务器（`--host-resolver-rules=MAP *.test 127.0.0.1`）中真实运行验证（原始机器可读结果见 `docs/e2e-results.json`）：

| 编号 | 验收测试项 | 真实 Chrome 验证方法与结果 | 状态 |
| :---: | :--- | :--- | :---: |
| 1 | 添加、编辑、删除网站规则 | 输入带协议端口路径的 URL 自动规范化为 `alpha.test`、修改配置项并删除临时规则，`chrome.storage.local` 状态一致 | PASS |
| 2 | 域名及子域名精确匹配 | `includeSubdomains=false` 时保留 `sub.alpha.test`；切换为 `true` 后精确清理 `sub.alpha.test` | PASS |
| 3 | 相似域名不会被错误清理 | 清理 `alpha.test`（含开启子域名后）时，`badalpha.test` 的浏览历史与 HTTP Cache 均完整保留 | PASS |
| 4 | 关闭指定网站最后一个标签页后自动清理 | 关闭最后一个 `alpha.test` 标签页后自动触发 `tab_close` 清理，历史记录清零且 HTTP Cache 状态为 `cleaned` | PASS |
| 5 | 同一网站存在多个标签页时不提前清理 | 同时打开 2 个 `alpha.test` 标签页，关闭第 1 个标签页后检查历史与缓存均未提前清理 | PASS |
| 6 | 多浏览器窗口正确处理 | 通过 `chrome.windows.create` 在第 2 个独立窗口打开 `alpha.test`，跨窗口准确识别存活标签页，直至最后一个窗口标签页关闭才清理 | PASS |
| 7 | 指定网站浏览历史被删除 | 调用真实 `chrome.history.search` 核实 `alpha.test` 历史记录数降为 `0` | PASS |
| 8 | 非指定网站历史记录及缓存保持不变 | `keep.test` 历史记录保留，且再次访问时 `/cached-asset.js` 直接命中本地 HTTP Cache（服务端命中计数保持为 `1`） | PASS |
| 9 | Cookies、LocalStorage、IndexedDB 等登录相关数据保持不变 | `alpha.test` 清理后重新打开只读校验页：HTTP Cache 已被清除（服务端命中计数从 `1` 增至 `2`），而持久化 Cookie、Session Cookie、`localStorage` JWT 与 `IndexedDB` 密钥 **100% 完整保留** | PASS |
| 10 | 浏览器正常退出及重新启动后的补偿清理 | 关闭模式 A 仅启用模式 C，访问 `graceful-exit.test` 后正常关闭并重启 Chrome，自动完成 `startup_compensation` 历史与缓存清理 | PASS |
| 11 | 浏览器强制退出后的补偿清理 | 访问 `force-kill.test` 后向 Chrome 进程发送 `SIGKILL` 模拟崩溃强退，重启 Chrome 后自动触发 `startup_compensation` 清空遗留数据 | PASS |
| 12 | Service Worker 重启后的状态恢复 | 打开 `sw-recover.test` 后通过 CDP 终止后台 Service Worker，随后关闭标签页，SW 自动唤醒并从持久化 `sc_tab_state` 恢复域名完成清理 | PASS |
| 13 | 全局暂停后不执行任何自动清理 | 将 `globalEnabled` 设为 `false` 后访问并关闭 `paused.test`，未执行任何自动清理，历史记录完整保留 | PASS |
| 14 | API 执行失败时不会触发全局清理 | 注入抛错的 `browsingData.remove` 与空 Origin 场景，验证安全返回 `failed` / `skipped_no_origins`，绝不调用全局 `removeCache()`，`keep.test` 零受影响 | PASS |
| 15 | 重复事件、并发清理及任务去重 | 并发关闭 4 个 `concurrent.test` 标签页，任务协调器合并去重为 **1 次** 清理调用并仅生成 **1 条** 清理日志 | PASS |
| 附加 | 模式 B 真实导航离开清理与 Popup UI 渲染 | 在同一标签页从 `modeb.test` 导航至 `keep.test` 自动触发 `domain_leave` 清理；加载 `popup.html` 验证已管理站点计数与 DOM 正常渲染 | PASS |
