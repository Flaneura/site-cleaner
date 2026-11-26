# Changelog

本项目的所有版本变更均记录于此文件。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化版本（SemVer）。

## [0.1.0] - 开发中 (2026-11-26)

### Phase 0 - 项目初始化与 API 可行性验证
- 初始化独立项目仓库 `SiteCleaner` 与基础目录规范。
- 新增项目核心文档：`README.md`、`ROADMAP.md`、`CHANGELOG.md`、`AGENTS.md`、`PRIVACY.md`、`.gitignore`。
- 完成 Chrome Extension Manifest V3 官方 API 可行性核查（`docs/API_FEASIBILITY.md`），确认 `browsingData`、`history`、`tabs`、`storage.local` / `storage.session` 及 Service Worker 生命周期方案。
