/**
 * DSH Insights Web 查看器 —— 独立 HTTP 服务，展示会话时间线与跨会话知识库。
 * 读取 JSON 数据文件（由 Host 插件导出），零依赖。
 */
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' }
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]))

export class InsightsViewer {
  constructor({ port = 7790, dataFile, dir = path.dirname(new URL(import.meta.url).pathname) } = {}) {
    this.port = port
    this.dataFile = dataFile
    this.dir = dir
    this.data = { knowledge: [], timelines: {} }
  }

  async load() {
    if (!this.dataFile) return
    try { this.data = JSON.parse(await fs.readFile(this.dataFile, 'utf8')) } catch {}
  }

  async start() {
    await this.load()
    this.server = http.createServer((req, res) => this._handle(req, res))
    await new Promise(r => this.server.listen(this.port, '127.0.0.1', r))
  }
  async stop() { if (this.server) await new Promise(r => this.server.close(r)) }

  async _handle(req, res) {
    const u = new URL(req.url, 'http://x')
    if (u.pathname === '/api/data') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify(this.data))
    }
    if (u.pathname === '/' || u.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(this.render())
    }
    let file = u.pathname.slice(1)
    const fp = path.join(this.dir, file)
    if (!fp.startsWith(this.dir)) { res.writeHead(403).end(); return }
    try {
      const buf = await fs.readFile(fp)
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'text/plain' })
      res.end(buf)
    } catch { res.writeHead(404).end('404') }
  }

  render() {
    const kn = this.data.knowledge || []
    const tl = this.data.timelines || {}
    const sessions = Object.keys(tl)
    const knowledgeHtml = kn.length
      ? kn.map(k => `<div class="item"><span class="tag ${esc(k.type)}">${esc(k.label || k.type)}</span><div class="txt">${esc(k.text)}</div><div class="meta">${esc(k.sessionId || '')} · ${new Date(k.at).toLocaleString('zh-CN')}</div></div>`).join('')
      : '<p class="empty">暂无知识。Host 插件订阅会话事件后会自动提取。</p>'
    const sessionHtml = sessions.length
      ? sessions.map(s => `<option value="${esc(s)}">${esc(s)} (${tl[s].length} 事件)</option>`).join('')
      : '<option value="">暂无会话</option>'
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DSH Insights</title>
<style>body{font-family:system-ui,sans-serif;max-width:1000px;margin:32px auto;padding:0 20px;color:#222}h1{font-size:22px}h2{font-size:16px;margin-top:28px}.item{border:1px solid #ddd;border-radius:8px;padding:12px;margin:8px 0}.tag{display:inline-block;font-size:11px;padding:2px 8px;border-radius:10px;background:#eee;color:#555}.tag.decision{background:#e8f0e8;color:#2d6a2d}.tag.todo{background:#fff3d6;color:#8a6a00}.tag.bug{background:#fde8e8;color:#a33}.tag.config{background:#e6eef8;color:#2a5a8a}.txt{margin:8px 0}.meta{font-size:11px;color:#999}select{width:100%;padding:8px;margin-bottom:12px}.timeline{max-height:500px;overflow:auto;border:1px solid #ddd;border-radius:8px}.row{padding:8px 12px;border-bottom:1px solid #eee;font-size:13px}.row .t{color:#999;margin-right:10px}.row .k{color:#666;font-size:11px}.empty{color:#999}</style></head>
<body><h1>DSH Insights · 会话洞察</h1>
<h2>跨会话知识库（${kn.length} 条）</h2>${knowledgeHtml}
<h2>会话时间线</h2><select id="sess" onchange="show()">${sessionHtml}</select><div class="timeline" id="tl"></div>
<script>
const DATA=${JSON.stringify(this.data)};
function show(){const id=document.getElementById('sess').value;const items=(DATA.timelines||{})[id]||[];
document.getElementById('tl').innerHTML=items.map(x=>'<div class="row"><span class="t">'+new Date(x.at).toLocaleTimeString('zh-CN',{hour12:false})+'</span><span class="k">['+esc(x.kind)+']</span> '+esc(x.title)+(x.detail?'<div class="meta">'+esc(x.detail)+'</div>':'')+'</div>').join('')||'<p class="empty">无事件</p>'}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
show();
</script></body></html>`
  }
}
