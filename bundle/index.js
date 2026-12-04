/**
 * DSH Insights —— Host 插件：跨会话知识库 + 会话时间线。
 *
 * 规则遵循：session log 是唯一真相源；本插件从 session/event 派生状态，
 * 不追加新事件类型、不改写 log。知识存到自己的 storage domain（可选注入）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { projectEvent, buildTimeline, timelineStats } from './core/timeline.js'
import { extractFromTimeline, KnowledgeBase } from './core/knowledge.js'

/** Map<sessionId, items[]> -> 普通对象，Web 查看器期望的形状。 */
function timelinesToObject(timelines) {
  return Object.fromEntries(timelines instanceof Map ? timelines : Object.entries(timelines || {}))
}

export function apply(ctx) {
  const log = ctx.logger
  const kb = new KnowledgeBase()
  const timelines = new Map() // sessionId -> items[]
  let storage = null

  // 可选持久化：若 profile 暴露 storageDomain，则用它；否则纯内存
  const domain = ctx.get && ctx.get('storageDomain')
  const ready = domain
    ? domain.open({ name: 'dsh-insights', version: 1 }).then(d => { storage = d }).catch(() => {})
    : Promise.resolve()

  async function persist() {
    // 快照形状是 Web 查看器的契约：{ knowledge: [...], timelines: { sid: [...] } }。
    // 旧实现写的是 [...timelines]（Map 展开成 [k,v] 数组），查看器读不出任何会话。
    const data = { knowledge: kb.toJSON(), timelines: timelinesToObject(timelines) }

    // 文件导出：查看器是独立进程，只能靠文件交换数据。路径可由调用方覆盖
    // （ctx.options.insightsDataFile 或环境变量），导出失败不影响事件处理。
    const outFile = ctx.options?.insightsDataFile
      || process.env.INSIGHTS_DATA_FILE
      || path.resolve(process.cwd(), 'insights-data.json')
    try {
      fs.writeFileSync(outFile, JSON.stringify(data, null, 1) + '\n')
    } catch (e) { if (log) log.warn(`[insights] 导出失败: ${e.message}`) }

    if (!storage) return
    try {
      // 不同 storage domain API 形态可能不同，用最宽松的调用
      if (storage.set) await storage.set('state', data)
      else if (storage.put) await storage.put('state', data)
    } catch (e) { if (log) log.warn(`[insights] 持久化失败: ${e.message}`) }
  }

  // 导出节流：事件很密，每来一条就写盘既慢又没必要。首次事件后立即导出一次，
  // 之后最多每 EXPORT_INTERVAL_MS 写一次，保证查看器能跟上而磁盘不被刷爆。
  const EXPORT_INTERVAL_MS = 5000
  let exportTimer = null
  let dirty = false

  function scheduleExport() {
    if (exportTimer) return
    exportTimer = setTimeout(() => {
      exportTimer = null
      if (dirty) { dirty = false; persist() }
    }, EXPORT_INTERVAL_MS)
    // 插件卸载不该被一个待触发的定时器拖住
    if (exportTimer.unref) exportTimer.unref()
  }

  // 订阅会话事件（post-commit feed）
  if (ctx.on) {
    ctx.on('session/event', function (session, event) {
      try {
        const sid = session && (session.id || session.sessionId)
        if (!sid) return
        const item = projectEvent(event)
        if (!item) return
        const list = timelines.get(sid) || []
        list.push(item)
        if (list.length > 2000) list.shift()
        timelines.set(sid, list)

        // 知识提取（增量：只处理新事件）
        const found = extractFromTimeline([item], { sessionId: sid })
        kb.add(found)

        dirty = true
        scheduleExport()
      } catch (e) { if (log) log.warn(`[insights] 事件处理失败: ${e.message}`) }
    })
  }

  // 提供 agent 工具：检索知识 / 查看时间线
  if (ctx.tools && ctx.tools.register) {
    ctx.tools.register({
      name: 'insights_search',
      description: 'Search durable knowledge extracted from past sessions (decisions, todos, bugs, configs).',
      parameters: { type: 'object', properties: { q: { type: 'string' }, type: { type: 'string' } }, required: ['q'] },
      run: async ({ q, type }) => kb.search(q, { type, limit: 20 }),
    })
    ctx.tools.register({
      name: 'insights_timeline',
      description: 'Get the event timeline of a session with stats.',
      parameters: { type: 'object', properties: { sessionId: { type: 'string' } }, required: ['sessionId'] },
      run: async ({ sessionId }) => {
        const items = timelines.get(sessionId) || []
        return { items: items.slice(-200), stats: timelineStats(items) }
      },
    })
  }

  // 供 Web 查看器读取的只读面
  ctx.provide && ctx.provide('insights', {
    knowledge: () => kb.toJSON(),
    stats: () => kb.stats(),
    timeline: id => timelines.get(id) || [],
    sessions: () => [...timelines.keys()],
  })

  ctx.effect && ctx.effect(() => () => { persist() }, 'insights:persist')
  if (log) log.info('[insights] loaded')
}
