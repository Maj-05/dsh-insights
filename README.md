# DSH Insights

给 DeepSeek Harness 做两个东西：**跨会话知识库** 和 **会话时间线可视化**。

遵循 DSH 的规则：session log 是唯一真相源，插件从 `session/event` 派生状态，不造新事件类型、不改写历史。

## 组成

| 部分 | 位置 | 说明 |
|---|---|---|
| Host 插件 | `bundle/` | 订阅会话事件、提取知识、注册 agent 工具 |
| 核心逻辑 | `src/core/` | 时间线投影 + 知识提取（纯函数、零依赖） |
| Web 查看器 | `src/web/server.mjs` | 独立 HTTP 服务，展示时间线与知识库 |

## Agent 工具

- `insights_search({ q, type? })` — 检索跨会话知识（decision/conclusion/todo/bug/config）
- `insights_timeline({ sessionId })` — 会话时间线 + 统计（工具调用数、错误数、时长）

## Web 查看器

```bash
node src/web/server.mjs        # http://127.0.0.1:7790
```

读取 `insights-data.json`（Host 插件可导出的知识/时间线快照）并以网页展示。

## 设计取舍

- **确定性提取**：规则驱动，不靠 LLM 猜测；LLM 只作为可选增强点（未接入）
- **尊重 log**：只订阅、只派生；不 `Session.append()`、不造事件类型
- **可测试**：11 个测试覆盖时间线投影、知识抽取、去重检索、Web 渲染与 HTTP

## 测试

```bash
node --test tests/   # 11 项全过
```

## 许可

MIT
