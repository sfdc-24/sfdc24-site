/* Ops delivery projection. No credentials, board reads, or inferred deployments. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else { root.OpsGantt = api; api.mount(root.document, root); }
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';
  const STAGES = ['backlog', 'dev', 'staging', 'test', 'production'];
  const LABELS = ['Backlog', 'Development', 'Staging', 'Test', 'Production'];
  const COLORS = ['#697586', '#2563eb', '#7c3aed', '#b45309', '#15803d'];
  const STALE_MS = 30 * 60000;
  const SNAPSHOT_URL = 'https://raw.githubusercontent.com/sfdc-24/sfdc24-site/ops-delivery-snap/data/ops-delivery.json';
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const shown = v => String(v == null ? '' : v).replace(/\bGrok\b/g, 'Greg').replace(/\bCodex\b/g, 'Cody').replace(/\bAya\b/g, 'Cody').replace(/\bJenny\b/g, 'Jemma').replace(/\bGemini\b/g, 'Jemma').replace(/\bClaude\b/g, 'Clay').replace(/\bCopilot\b/g, 'Paired review').replace(/\bLiveKit\b/g, 'voice rooms').replace(/^Cursor\b/, 'Former agent').replace(/\bCursor\b/g, 'former agent');
  // Cursor is retired from the team. Its past work stays on the record (source data unchanged) but is shown as a
  // former agent's, never under the retired name and never reassigned to someone else.
  const ownerShown = v => /^\s*cursor\s*$/i.test(String(v == null ? '' : v)) ? 'Former agent' : shown(v);
  const date = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().replace('.000Z','Z') === v ? Date.parse(v) : null;
  function timeApi() {
    if (root.SFDC24LocalTime) return root.SFDC24LocalTime;
    if (typeof require === 'function') return require('./local-time.js');
    return null;
  }
  function stamp(value) {
    try {
      const api = timeApi();
      if (!api) return String(value == null ? '' : value);
      return api.formatWhen(typeof value === 'number' ? new Date(value) : value);
    } catch (err) {
      const raw = String(value == null ? '' : value);
      return raw.indexOf('UTC') < 0 ? raw + ' UTC' : raw;
    }
  }
  const text = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n;
  function sourceLabel(v) {
    return typeof v === 'string' && /^conference(?: #[1-9][0-9]*)?$/.test(v) ? v : null;
  }
  // Same allowlist as tools/ops_delivery.py allowed_public_link.
  function percentDecode(text) {
    let value = String(text);
    for (let pass = 0; pass < 8; pass++) {
      if (/%(?![0-9A-Fa-f]{2})/.test(value)) return null;
      let decoded;
      try { decoded = decodeURIComponent(value); }
      catch (err) { return null; }
      if (decoded === value) return value;
      value = decoded;
    }
    return null;
  }
  function idnaHost(host) {
    if (!host) return null;
    if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/.test(host)) return null;
    if (/[\/\\@\s#?:]/.test(host)) return null;
    try {
      const url = new URL('https://' + host);
      if (url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) return null;
      return url.hostname;
    } catch (err) { return null; }
  }
  function encodeSegment(segment) {
    return encodeURIComponent(segment).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
  }
  function allowedPublicLink(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim().replace(/\\/g, '/');
    if (!text || /[\u0000-\u001f]/.test(text)) return null;
    const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/.exec(text);
    if (!schemeMatch) return null;
    const scheme = schemeMatch[1].toLowerCase();
    let rest = schemeMatch[2];
    if (rest.slice(0, 2) !== '//') return null;
    rest = rest.slice(2);
    const cut = rest.search(/[?#]/);
    if (cut !== -1) rest = rest.slice(0, cut);
    const slash = rest.indexOf('/');
    let authority = slash === -1 ? rest : rest.slice(0, slash);
    let path = slash === -1 ? '' : rest.slice(slash);
    const at = authority.lastIndexOf('@');
    if (at !== -1) authority = authority.slice(at + 1);
    if (!authority || authority.charAt(0) === '[') return null;
    let host = authority;
    const colon = authority.lastIndexOf(':');
    if (colon !== -1) {
      host = authority.slice(0, colon);
      const port = authority.slice(colon + 1);
      if (port && !/^[0-9]+$/.test(port)) return null;
    }
    host = percentDecode(host);
    if (!host) return null;
    host = idnaHost(host);
    if (!host) return null;
    if (host.slice(0, 4) === 'www.') host = host.slice(4);
    if (scheme !== 'https' || host !== 'github.com') return null;
    path = percentDecode(path);
    if (path == null) return null;
    const resolved = [];
    path.replace(/\\/g, '/').split('/').forEach(segment => {
      if (segment === '' || segment === '.') return;
      if (segment === '..') {
        if (resolved.length) resolved.pop();
        return;
      }
      resolved.push(segment);
    });
    if (resolved.length < 2) return null;
    const owner = resolved[0].toLowerCase();
    let repo = resolved[1].toLowerCase();
    if (repo.slice(-4) === '.git') repo = repo.slice(0, -4);
    const canon = repo === 'sfdc24-site' ? 'sfdc24-site' : (repo === 'blackboard' ? 'Blackboard' : null);
    if (owner !== 'sfdc-24' || !canon) return null;
    let link = 'https://github.com/sfdc-24/' + canon;
    for (let i = 2; i < resolved.length; i++) link += '/' + encodeSegment(resolved[i]);
    return link;
  }
  function scrubText(value) {
    const text = String(value == null ? '' : value).replace(/(?<![A-Za-z0-9])(?:(?:https?|javascript|data|vbscript):|\/\/)[^\s<>"']*/gi, found => {
      let end = found.length;
      while (end > 0 && '.,);:]'.indexOf(found.charAt(end - 1)) !== -1) end--;
      const link = allowedPublicLink(found.slice(0, end));
      const trail = found.slice(end);
      return link ? link + trail : trail.replace(/[()[\]]/g, '');
    });
    return text.replace(/[ \t]{2,}/g, ' ').replace(/ +([.,);:])/g, '$1');
  }
  function safeLink(v) {
    return allowedPublicLink(v);
  }
  function conferencePublicLabel(value) {
    return sourceLabel(typeof value === 'string' ? value.trim() : value);
  }
  function publishedSource(value) {
    if (typeof value !== 'string') return 'unlinked';
    const text = value.trim();
    if (sourceLabel(text)) return text;
    const link = safeLink(text);
    if (link) return link;
    const plain = scrubText(text).trim();
    if (plain && !/(?:https?:)?\/\//i.test(plain) && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(plain) &&
        plain.length <= 400 && !/[\u0000-\u001f]/.test(plain)) return plain;
    return 'unlinked';
  }
  function validate(raw, now) {
    const stamp = raw && date(raw.observed_at);
    if (!raw || raw.schema_version !== 1 || stamp === null || stamp > now + 60000 ||
        !Array.isArray(raw.items) || raw.items.length > 100) throw Error('Invalid delivery snapshot');
    const ids = new Set();
    const limits = {title:180, project:80, owner:100, assignment:120, next:400, evidence:400};
    const items = raw.items.map(x => {
      const fields = {};
      if (x) Object.keys(limits).forEach(key => { fields[key] = scrubText(x[key]).trim(); });
      if (!x || !text(x.id, 80) || ids.has(x.id) || Object.keys(limits).some(key => !text(fields[key], limits[key])) ||
          !STAGES.includes(x.stage) || !['recorded','blocked','pending','verified'].includes(x.status) ||
          date(x.observed_at) === null || date(x.observed_at) > stamp ||
          !Array.isArray(x.periods) || x.periods.length > 20) throw Error('Invalid delivery item');
      ids.add(x.id);
      const periods = x.periods.map(p => {
        const start = date(p.start), end = date(p.end);
        if (!STAGES.includes(p.stage) || !['actual','planned'].includes(p.kind) || start === null ||
            end === null || end < start || (p.kind === 'actual' && end > date(x.observed_at))) throw Error('Invalid delivery period');
        return {stage:p.stage, kind:p.kind, start:p.start, end:p.end};
      });
      // Whitelist fields: no raw payloads, tokens or invented merge/deploy flags.
      return {id:x.id,title:fields.title,project:fields.project,owner:fields.owner,assignment:fields.assignment,stage:x.stage,
        status:x.status,next:fields.next,evidence:fields.evidence,observed_at:x.observed_at,
        source:publishedSource(x.source),periods};
    });
    return {schema_version:1, observed_at:raw.observed_at, items};
  }
  function select(items, filters) {
    return items.filter(x => ['project','owner','stage'].every(k => !filters[k] || filters[k] === x[k]));
  }
  function freshness(snapshot, now, failed) {
    if (!snapshot) return 'Delivery data unavailable — retry refresh. No progress inferred.';
    const minutes = Math.max(0, Math.floor((now - date(snapshot.observed_at)) / 60000));
    return (failed ? 'Refresh failed — retained snapshot. ' : '') +
      (now - date(snapshot.observed_at) >= STALE_MS ? 'STALE · ' : 'Published snapshot · ') +
      minutes + 'm old · observed ' + stamp(snapshot.observed_at) + ' · checks every 120s, not live activity';
  }
  function accept(state, raw, now) {
    try {
      const snapshot = validate(raw, now);
      if (state.snapshot && date(snapshot.observed_at) < date(state.snapshot.observed_at)) throw Error('Older snapshot');
      return {snapshot, failed:false};
    } catch (_) { return {snapshot:state.snapshot || null,failed:true}; }
  }
  const fail = state => ({snapshot:state.snapshot || null,failed:true});
  function renderRows(items, now) {
    if (!items.length) return '<p class="og-empty">No work items match these filters.</p>';
    return '<div class="og-table-wrap" tabindex="0" role="region" aria-label="Delivery work details"><table><caption>Owners, evidence and next action</caption><thead><tr><th scope="col">Work / owner</th><th scope="col">Stage / status</th><th scope="col">Timeline evidence</th><th scope="col">Next action</th></tr></thead><tbody>' + items.map(x => {
      const old = now - date(x.observed_at) >= STALE_MS;
      const periods = x.periods.map(p => esc(p.kind === 'planned' ? 'Planned' : 'Recorded') + ' ' + esc(LABELS[STAGES.indexOf(p.stage)]) + ': ' + esc(stamp(p.start)) + ' → ' + esc(stamp(p.end))).join('<br>');
      const title = esc(shown(x.title));
      const link = safeLink(x.source);
      const head = link ? '<a href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">'+title+'</a>' : title;
      const privateLabel = sourceLabel(x.source);
      const labelHtml = privateLabel ? '<small>'+esc(privateLabel)+'</small>' : '';
      return '<tr><td>'+head+labelHtml+'<small>'+esc(x.project)+' · '+esc(ownerShown(x.owner))+'</small><small>'+esc(shown(x.assignment))+'</small></td><td><span class="og-badge">'+esc(LABELS[STAGES.indexOf(x.stage)])+'</span><small>'+esc(shown(x.status))+(old ? ' · stale observation' : '')+'</small></td><td>'+(periods || 'Dates not scheduled / not evidenced')+'<small>'+esc(shown(x.evidence))+'</small><small>Observed '+esc(stamp(x.observed_at))+'</small></td><td>'+esc(shown(x.next))+'</td></tr>';
    }).join('') + '</tbody></table></div>';
  }
  function chartConfig(items) {
    const datasets = [];
    STAGES.forEach((stage, i) => ['actual','planned'].forEach(kind => {
      const points = [];
      items.forEach((x, row) => x.periods.filter(p => p.stage === stage && p.kind === kind).forEach(p =>
        points.push({x:[date(p.start),date(p.end)],y:x.id,row})));
      if (points.length) datasets.push({label:LABELS[i]+' · '+(kind === 'actual'?'recorded':'planned'),data:points,
        backgroundColor:kind === 'actual'?COLORS[i]:COLORS[i]+'25',borderColor:COLORS[i],borderWidth:2,
        grouped:false,barThickness:13,minBarLength:3});
    }));
    const times = items.flatMap(x => x.periods.flatMap(p => [date(p.start),date(p.end)]));
    const fmt = v => stamp(Number(v));
    return {type:'bar',data:{labels:items.map(x=>x.id),datasets},options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,animation:false,
      scales:{x:{type:'linear',min:times.length?Math.min(...times)-300000:undefined,max:times.length?Math.max(...times)+300000:undefined,
        title:{display:true,text:'Recorded / planned timeline'},ticks:{maxTicksLimit:7,callback:fmt}},
        y:{type:'category',grid:{display:false},ticks:{autoSkip:false,callback:v=>items[v]?shown(items[v].title)+' · '+ownerShown(items[v].owner):''}}},
      plugins:{legend:{position:'bottom'},tooltip:{callbacks:{title:ctx=>{const p=ctx[0]; return shown(items[p.raw.row].title);},label:ctx=>ctx.dataset.label+': '+fmt(ctx.raw.x[0])+' → '+fmt(ctx.raw.x[1])}}}}};
  }
  function mount(doc, win) {
    const host = doc.getElementById('delivery-gantt');
    if (!host) return;
    let state = {snapshot:null,failed:false}, chart = null, busy = false;
    const filters = {project:'',owner:'',stage:''};
    host.innerHTML = '<header class="og-heading"><div><p class="og-kicker">Delivery overview</p><h2>Work, owners &amp; release timeline</h2></div><button type="button" id="og-refresh">Refresh</button></header><p id="og-freshness" role="status">Loading delivery snapshot…</p><div id="og-filters" class="og-filters"></div><div id="og-stages" class="og-stages" aria-label="Delivery stages"></div><p class="og-note">Solid bars: recorded intervals. Outlined bars: plans, not promises. Undated work stays in the list. Merged code is not production proof.</p><div class="og-chart-scroll" tabindex="0" role="region" aria-label="Scrollable delivery Gantt"><div id="og-chart-box"><canvas id="og-chart" role="img" aria-label="Delivery Gantt; equivalent evidence is in the work table below"></canvas></div></div><p id="og-chart-note" class="og-note"></p><div id="og-rows"></div>';
    const el = id => doc.getElementById(id);
    function clock() {
      const message = freshness(state.snapshot,Date.now(),state.failed);
      if (el('og-freshness').textContent !== message) el('og-freshness').textContent = message;
    }
    function draw() {
      clock();
      const items = select(state.snapshot ? state.snapshot.items : [],filters);
      el('og-stages').innerHTML = STAGES.map((s,i)=>'<span><b>'+LABELS[i]+'</b> '+items.filter(x=>x.stage===s).length+'</span>').join('');
      el('og-rows').innerHTML = renderRows(items,Date.now());
      if (chart) { chart.destroy(); chart=null; }
      const hasDates = items.some(x=>x.periods.length);
      el('og-chart-note').textContent = !hasDates ? 'No evidenced or planned dates for this selection yet.' :
        !win.Chart ? 'Chart library unavailable. All dates and owners remain available in the table.' : 'Open a work item for its source. A current stage is a recorded observation, not proof an agent is online.';
      el('og-chart-box').hidden = !hasDates || !win.Chart;
      if (hasDates && win.Chart) {
        el('og-chart-box').style.height = Math.max(260,items.length*45+100)+'px';
        chart = new win.Chart(el('og-chart'),chartConfig(items));
      }
    }
    function setupFilters() {
      const items = state.snapshot ? state.snapshot.items : [];
      el('og-filters').innerHTML = ['project','owner','stage'].map(k=>{
        const values = k==='stage'?STAGES:[...new Set(items.map(x=>x[k]))].sort();
        if (!values.includes(filters[k])) filters[k]='';
        return '<label>'+k[0].toUpperCase()+k.slice(1)+'<select id="og-'+k+'"><option value="">All '+k+'s</option>'+values.map(v=>'<option value="'+esc(v)+'"'+(v===filters[k]?' selected':'')+'>'+esc(k==='stage'?LABELS[STAGES.indexOf(v)]:k==='owner'?ownerShown(v):v)+'</option>').join('')+'</select></label>';
      }).join('');
      Object.keys(filters).forEach(k=>el('og-'+k).addEventListener('change',()=>{filters[k]=el('og-'+k).value;draw();}));
    }
    async function readSnapshot(url) {
      const controller = new AbortController();
      const timeout = win.setTimeout(()=>controller.abort(),10000);
      try {
        const res = await win.fetch(url,{cache:'no-store',credentials:'omit',signal:controller.signal});
        if (!res.ok) throw Error('Snapshot fetch failed');
        const body = await res.text();
        if (body.length > 200000) throw Error('Oversized snapshot');
        const candidate = accept(state,JSON.parse(body),Date.now());
        if (candidate.failed) throw Error('Invalid snapshot');
        return candidate;
      } finally { win.clearTimeout(timeout); }
    }
    async function refresh() {
      if (busy) return;
      busy=true; el('og-refresh').disabled=true;
      try {
        state = await readSnapshot(SNAPSHOT_URL);
      } catch (_) {
        // Only bootstrap from the checked-in receipt. Never replace a newer
        // retained hosted snapshot with old fallback data after a failed poll.
        if (!state.snapshot) {
          try { state=await readSnapshot('/data/ops-delivery.json'); } catch (_) {}
        }
        state=fail(state);
      } finally { busy=false;el('og-refresh').disabled=false;setupFilters();draw(); }
    }
    el('og-refresh').addEventListener('click',refresh);
    refresh();
    const ageTimer=win.setInterval(clock,1000), refreshTimer=win.setInterval(()=>{if(!doc.hidden) refresh();},120000);
    win.addEventListener('pagehide',(event={})=>{if(event.persisted)return;win.clearInterval(ageTimer);win.clearInterval(refreshTimer);if(chart)chart.destroy();});
    win.addEventListener('pageshow',event=>{if(event.persisted){clock();refresh();}});
  }
  return {STAGES,STALE_MS,SNAPSHOT_URL,esc,ownerShown,safeLink,scrubText,publishedSource,conferencePublicLabel,sourceLabel,validate,select,freshness,accept,fail,renderRows,chartConfig,mount};
});
