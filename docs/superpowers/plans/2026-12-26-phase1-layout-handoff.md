# BWatch 第一阶段实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 让三屏布局可独立排错，保留可读单文件，并能把同一任务交给新会话或纯聊天模型。

**Architecture:** 入口保留原有启动顺序，显式导入无 DOM 的排列算法。构建和资料导出在本地运行，共用布局导航。后续阶段才迁移播放器等其他功能。

**Tech Stack:** 原生 JavaScript、ES Modules、Node.js、esbuild、Python Playwright。

**Spec:** [设计与验收](../specs/2026-12-26-bwatch-modules-design.md)

## Global Constraints

以 3.16.0 对照，保持版本、权限、启动时机、更新地址与配置，禁止自动上传和推送。任务资料使用脱敏样例。

## Review Focus

- 普通页无导播副作用，正式成品不暴露测试对象。
- 极窄容器、空列表与平分时的列数选择保持原有行为。
- 成品和源码不一致时只读检查失败，保留临时改动。
- 导出目录越界、隐私信息和过期材料不能静默通过。
- 缺失、重复或超限的片段必须明确报告。

### Task 1: 单文件构建与布局

- [x] 在原版运行 `python tests/director_browser.py`，预期现有回归通过。
- [x] 编写 `tests/layout.test.js` 和 `tests/build.test.js`，执行 `node --test` 观察模块缺失。
- [x] 建立 `package.json`、锁文件、`scripts/build.js`、`src/metadata.txt` 与 `src/main.js`，从 `src/layout/arrange.js` 导入 layoutColumns 和 packSlots。传入像素尺寸和百分比区域，返回列数及坐标。
- [x] 验证构建稳定性、元数据、临时补丁回迁、普通页及导播页启动。运行 `npm test` 与调整后的离线回归，验证三路下播、保留播放器和场景。单独提交。

### Task 2: 接手与本地资料

- [ ] 在 `tests/context.test.js` 覆盖白名单、隐私、体积、缺失、过期和失败清理。先确认导出入口尚不可用。
- [ ] 建立 `scripts/context.js` 和布局索引。用 `npm run context -- layout` 验证只输出本地 Markdown，手动检查内容。
- [ ] 更新 README、AGENTS.md、交接模板与教学手册。检查导航，进行无历史接手演练。运行全部回归与构建一致性检查，单独提交。

### Task 3: 独立复核

- [ ] 核对分支差异，处理关键回归并复测，记录未验证范围。保持当前分支，不合并、不推送。
