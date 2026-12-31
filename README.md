# DSH Insights

给 DeepSeek Harness 做两个东西：**跨会话知识库** 和 **会话时间线可视化**。

遵循 DSH 的规则：session log 是唯一真相源，插件从 `session/event` 派生状态，不造新事件类型、不改写历史。

## 组成

| 部分 | 位置 | 说明 |
|---|---|---|
| Host 插件 | `bundle/` | 订阅会话事件、提取知识、注册 agent 工具；`bundle/core/` 是 `src/core/` 的打包副本 |
| 核心逻辑 | `src/core/` | 时间线投影 + 知识提取 + 溯源定位（纯函数、零依赖） |
| Web 查看器 | `src/web/server.mjs` | 独立 HTTP 服务，展示时间线与知识库 |

## Agent 工具

- `insights_search({ q, type? })` — 检索跨会话知识（decision/conclusion/todo/bug/config）
- `insights_timeline({ sessionId })` — 会话时间线 + 统计（工具调用数、错误数、时长）

## Web 查看器

```bash
node src/web/server.mjs        # http://127.0.0.1:7790
```

默认读取当前目录的 `insights-data.json`，也可用 `INSIGHTS_DATA_FILE` 指定快照路径。刷新网页或请求 `/api/data` 时重新读取。文件暂时不可读、JSON 不完整或列表结构错误时，继续显示上一次有效快照。

### 数据从哪来

Host 插件订阅 `session/event`，按事件增量更新内存状态，并**节流导出**
（首个事件后立即写，之后最多每 5 秒一次）到：

- `ctx.options.insightsDataFile`，或
- 环境变量 `INSIGHTS_DATA_FILE`，或
- 默认 `$PWD/insights-data.json`

快照形状是查看器的契约：`{ knowledge: [...], timelines: { [sessionId]: items[] } }`。
插件卸载时（`ctx.effect` 清理）还会补写一次，避免节流中的改动丢失。

### 筛选时间线

选择当前会话中的事件类型（例如工具调用 `tool-call`），也可以在标题和详情中搜索文字。两项筛选可同时使用。「回合错误与疑似工具错误」包含 `turn-error` 和按文本推测的工具错误。查看器会忽略 `no error`、`0 failures` 等短语，再检查工具结果中是否还有 `error` 或 `fail`（不区分大小写）。疑似错误需结合原文确认。

点击「重置筛选」、切换会话或查看知识来源都会清空筛选。溯源位置按完整时间线计算。

### 记忆溯源

知识库每一条都可以点。点击后：

1. 自动切到它所属的会话；
2. 时间线只渲染**命中事件前后各 3 条**上下文；
3. 命中那一行高亮并标「知识来源」，其余行淡化；
4. 顶部提示栏说明它在会话里的位置（第 N/M 条），点「返回全部」恢复全量。

定位优先用知识条目自带的 `seq` 精确匹配；老数据没有 `seq` 时退化为按文本包含
查找。找不到时不会假装成功，而是明确提示该会话里已无此事件（可能已被裁剪）。
纯逻辑在 `src/core/timeline.js` 的 `provenanceOf()`，前端内联同构实现，零依赖。

## 设计取舍

- **确定性提取**：规则驱动，不靠 LLM 猜测；LLM 只作为可选增强点（未接入）
- **尊重 log**：只订阅、只派生；不 `Session.append()`、不造事件类型
- **知识可回溯**：每条知识保留 `sessionId` + `seq`，能回到它的诞生现场，
  而不是给出一个无法验证的结论
- **可测试**：16 个测试覆盖时间线投影、知识抽取、去重检索、溯源定位、Web 渲染与 HTTP

## 测试

```bash
node --test tests/              # 16 项全过
node scripts/verify-bundle.mjs bundle   # 校验可安装的 DSH bundle
```

## 许可

MIT
