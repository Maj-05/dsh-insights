/**
 * DSH Insights Web 查看器 —— 独立 HTTP 服务，展示会话时间线与跨会话知识库。
 * 读取 JSON 数据文件（由 Host 插件导出），零依赖。
 */
import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' }
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]))

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const displayFields = ['type', 'label', 'text', 'sessionId', 'at', 'seq', 'title', 'kind', 'detail']
const isList = value => Array.isArray(value) && value.every(item =>
  isRecord(item) && displayFields.every(key => item[key] == null || typeof item[key] !== 'object')
)

function isSnapshot(data) {
  return isRecord(data) && isList(data.knowledge) && isRecord(data.timelines)
    && Object.values(data.timelines).every(isList)
}

// HTML 解析器会识别字符串里的结束标签。先编码为 JS 字符串，再转义所有左尖括号。
function inlineJSON(data) {
  return JSON.stringify(JSON.stringify(data)).replaceAll('<', '\\u003c')
}

export class InsightsViewer {
  constructor({ port = 7790, dataFile, dir = path.dirname(fileURLToPath(import.meta.url)) } = {}) {
    this.port = port
    this.dataFile = dataFile
    this.dir = dir
    this.data = { knowledge: [], timelines: {} }
  }

  async load() {
    if (!this.dataFile) return
    // 按请求顺序读取，避免较慢的旧读取覆盖新快照。
    this.pending = (this.pending || Promise.resolve()).then(async () => {
      try {
        const next = JSON.parse(await fs.readFile(this.dataFile, 'utf8'))
        if (isSnapshot(next)) this.data = next
      } catch {
        // 文件替换中或尚未写完，保留上次有效快照。
      }
    })
    await this.pending
  }

  async start() {
    await this.load()
    this.server = http.createServer((req, res) => this._handle(req, res))
    await new Promise(r => this.server.listen(this.port, '127.0.0.1', r))
  }
  async stop() { if (this.server) await new Promise(r => this.server.close(r)) }

  async _handle(req, res) {
    const u = new URL(req.url, 'http://x')
    const page = u.pathname === '/' || u.pathname === '/index.html'
    if (page || u.pathname === '/api/data') {
      await this.load()
      res.setHeader('Cache-Control', 'no-store')
    }
    if (u.pathname === '/api/data') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      return res.end(JSON.stringify(this.data))
    }
    if (page) {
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
    // 每条知识带一个可点击的溯源入口。data-k 是它在 knowledge 数组里的下标，
    // 前端据此调用 trace()（与 core 的 provenanceOf 同构的浏览器内联实现）。
    const knowledgeHtml = kn.length
      ? kn.map((k, i) => `<div class="item" data-k="${i}" onclick="trace(${i})"><span class="tag ${esc(k.type)}">${esc(k.label || k.type)}</span><div class="txt">${esc(k.text)}</div><div class="meta">${esc(k.sessionId || '')} · ${new Date(k.at).toLocaleString('zh-CN')}${k.sessionId ? ' · <span class="trace-hint">查看来源 ↗</span>' : ''}</div></div>`).join('')
      : '<p class="empty">暂无知识。Host 插件订阅会话事件后会自动提取。</p>'
    const sessionHtml = sessions.length
      ? sessions.map(s => `<option value="${esc(s)}">${esc(s)} (${tl[s].length} 事件)</option>`).join('')
      : '<option value="">暂无会话</option>'
    return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DSH Insights</title>
<style>body{font-family:system-ui,sans-serif;max-width:1000px;margin:32px auto;padding:0 20px;color:#222}h1{font-size:22px}h2{font-size:16px;margin-top:28px}.item{border:1px solid #ddd;border-radius:8px;padding:12px;margin:8px 0}.tag{display:inline-block;font-size:11px;padding:2px 8px;border-radius:10px;background:#eee;color:#555}.tag.decision{background:#e8f0e8;color:#2d6a2d}.tag.todo{background:#fff3d6;color:#8a6a00}.tag.bug{background:#fde8e8;color:#a33}.tag.config{background:#e6eef8;color:#2a5a8a}.txt{margin:8px 0}.meta{font-size:11px;color:#999}select{width:100%;padding:8px;margin-bottom:12px}.timeline{max-height:500px;overflow:auto;border:1px solid #ddd;border-radius:8px}.row{padding:8px 12px;border-bottom:1px solid #eee;font-size:13px}.row .t{color:#999;margin-right:10px}.row .k{color:#666;font-size:11px}.empty{color:#999}
.item{cursor:pointer;transition:border-color .15s,background .15s}
.item:hover{border-color:#8bb0d8;background:#f7fbff}
.item.active{border-color:#3a7bd5;background:#eef5ff}
.trace-hint{color:#3a7bd5}
#traceBar{display:none;margin:10px 0;padding:10px 14px;background:#eef5ff;border:1px solid #b9d4f0;border-radius:8px;font-size:13px}
#traceBar button{float:right;border:1px solid #b9d4f0;background:#fff;border-radius:6px;padding:2px 10px;cursor:pointer}
.row.hit{background:#fff8d6;border-left:3px solid #e6a700;padding-left:9px}
.row.hit .k{color:#a67c00;font-weight:600}
.row.ctx{opacity:.62}
.badge{display:inline-block;font-size:10px;margin-left:6px;padding:1px 6px;border-radius:8px;background:#e6a700;color:#fff}</style></head>
<body><h1>DSH Insights · 会话洞察</h1>
<h2>跨会话知识库（${kn.length} 条）</h2>${knowledgeHtml}
<h2>会话时间线</h2><div id="traceBar"><button onclick="clearTrace()">返回全部</button><span id="traceMsg"></span></div>
<select id="sess" onchange="show()">${sessionHtml}</select><div class="timeline" id="tl"></div>
<script>
const DATA=JSON.parse(${inlineJSON(this.data)});
const KN=DATA.knowledge||[];

// 与 src/core/timeline.js 的 provenanceOf 同构：浏览器端不引模块，
// 只保留渲染需要的那部分决策（按 seq 精确匹配，退化为文本包含）。
function provenance(k,items){
  if(!k||!Array.isArray(items)||!items.length) return null;
  let i=-1;
  if(k.seq!=null) i=items.findIndex(x=>x.seq===k.seq);
  if(i===-1&&k.text){const n=String(k.text).slice(0,40);i=items.findIndex(x=>String(x.detail||'').includes(n));}
  if(i===-1) return null;
  const W=3,start=Math.max(0,i-W),end=Math.min(items.length,i+W+1);
  return {index:i,start,items:items.slice(start,end)};
}

function trace(i){
  const k=KN[i]; if(!k) return;
  const sid=k.sessionId; const items=(DATA.timelines||{})[sid]||[];
  document.getElementById('sess').value=sid;
  document.querySelectorAll('.item').forEach(el=>el.classList.toggle('active',+el.dataset.k===i));
  const p=provenance(k,items);
  const bar=document.getElementById('traceBar'), msg=document.getElementById('traceMsg');
  bar.style.display='block';
  if(!p){ msg.textContent='这条知识来自「'+(sid||'未知会话')+'」，但该会话的时间线里已经找不到它了（可能已被裁剪）。'; show(); return; }
  msg.textContent='溯源「'+(k.label||k.type)+'」：位于 '+(sid)+'，第 '+(p.index+1)+'/'+items.length+' 条事件，下方显示前后各 3 条上下文。';
  show(p);
}

function clearTrace(){
  document.getElementById('traceBar').style.display='none';
  document.querySelectorAll('.item').forEach(el=>el.classList.remove('active'));
  show();
}

// 传入 p 时只渲染窗口；否则渲染整条时间线。
function show(p){
  const id=document.getElementById('sess').value;
  const all=(DATA.timelines||{})[id]||[];
  const items=p?p.items:all;
  if(!items.length){document.getElementById('tl').innerHTML='<p class="empty">无事件</p>';return;}
  document.getElementById('tl').innerHTML=items.map((x,i)=>{
    const isHit=p&&p.start+i===p.index;
    const cls=isHit?'row hit':(p?'row ctx':'row');
    return '<div class="'+cls+'"><span class="t">'+new Date(x.at).toLocaleTimeString('zh-CN',{hour12:false})+'</span><span class="k">['+esc(x.kind)+']</span> '+esc(x.title)+(isHit?'<span class="badge">知识来源</span>':'')+(x.detail?'<div class="meta">'+esc(x.detail)+'</div>':'')+'</div>';
  }).join('');
}

function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
show();
</script></body></html>`
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const dataFile = process.env.INSIGHTS_DATA_FILE || path.resolve('insights-data.json')
  const viewer = new InsightsViewer({ dataFile })
  await viewer.start()
  console.log('DSH Insights http://127.0.0.1:' + viewer.port)
}
