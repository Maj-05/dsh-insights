# DSH Insights · 会话洞察

给 DSH 加一层**跨会话记忆**：从会话事件流里提取决策、待办、问题和配置，让 agent 以后能检索到；同时提供会话时间线可视化。

## 规则遵循

- Session log 是唯一真相源；本插件**只订阅** `session/event`，不追加新事件类型、不改写历史
- 状态从事件派生；可选持久化到 profile 的 storage domain，失败时退化为内存
- 不读取其它插件的 DOM / 样式 / 源码

## 能力

- `insights_search` 工具：检索跨会话知识（支持按类型过滤：decision/todo/bug/config）
- `insights_timeline` 工具：查看某会话的事件时间线与统计（工具调用数、错误数、时长）
- Web 查看器：`node src/web/server.mjs`，浏览器打开 `http://127.0.0.1:7790`

## 提取规则

规则驱动、确定性（不依赖 LLM）：

| 类型 | 触发词 |
|---|---|
| 决策 decision | 决定/选择/采用/改用/最终方案 |
| 结论 conclusion | 结论/确认/发现 |
| 待办 todo | TODO/待办/下次/需要补/未完成 |
| 问题 bug | bug/错误/报错/失败/问题 |
| 配置 config | 配置/设置为/改成/参数 |

## 限制

- 只从用户/助手/工具结果/命令/上下文事件提取，不扫描系统提示词
- 知识条目上限 200/文本，超出截断
- 内存模式下重启 DSH 后知识清空；持久化取决于 profile 是否暴露 storage domain
