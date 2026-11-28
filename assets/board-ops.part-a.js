!function(root){var api=function(){"use strict";var SAME="/data/board-ops-snap.json",BRANCH="https://raw.githubusercontent.com/sfdc-24/sfdc24-site/board-ops-snap/data/board-ops-snap.json",REFRESH_MIN=60,REFRESH_MAX=120,ID_PREFIX=16,STATUSES={hot:1,warm:1,cool:1,quiet:1},PHASES={DISPATCH:1,ACK:1,COMMIT:1,REVIEW:1,RESULT:1,NOGO:1},HEALTHS={ok:1,degraded:1,unknown:1},CONCLUSIONS={success:1,failure:1,cancelled:1,skipped:1,unknown:1},REPOS={"sfdc24-site":1,Blackboard:1,conference:1},TS_RE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,IDENT_RE=/^[a-z0-9][a-z0-9._-]{0,31}$/,WORK_RE=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/,LABEL_RE=/^[A-Za-z0-9][A-Za-z0-9 .,:/#+-]{0,63}$/,TITLE_RE=/^[A-Za-z0-9][A-Za-z0-9 .,'’+\-\/]{0,159}$/,JARGON_RE=/blackboard|motherboard/i,URL_RE=/^https:\/\/github\.com\/sfdc-24\/(?:sfdc24-site|Blackboard)\/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]{0,160}$/,RETIRED_RE=/foundry|azure/i,EMAIL_RE=/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,SECRET_VALUE_RE=new RegExp(["ghp_","github_pat_","gho_","glpat-","xox[baprs]-","sk-","ya29\\.","AKIA[0-9A-Z]{16}","-----BEGIN "].join("|"),"i"),FORBIDDEN={email:1,"e-mail":1,mail:1,token:1,access_token:1,refresh_token:1,id_token:1,secret:1,password:1,passwd:1,credential:1,credentials:1,api_key:1,apikey:1,authorization:1,auth:1,transcript:1,payload:1,raw:1,body:1,cookie:1,cookies:1,session:1,private_key:1,bearer:1},CAPS={agents:12,open_work:16,edges:24,envs:6,ci:8,branches:8},BRANCH_KINDS={feature:1,fix:1,chore:1},BRANCH_RE=/^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/,ROLES=[{id:"claude-code-cli",name:"Claude",role:"Implementation & release",icon:"shield"},{id:"codex",name:"Codex",role:"PM & test lead",icon:"bulb"},{id:"jev",name:"Jev",role:"Gatekeeper · scores and ranks",icon:"check"},{id:"gemini",name:"Gemini",role:"Adversarial reasoning",icon:"cloud"},{id:"grok",name:"Grok Bot",role:"Strategy",icon:"target"},{id:"copilot",name:"Copilot Agents",role:"PR review & living docs",icon:"chat"}];function forbiddenKey(key){if("string"!=typeof key)return!0;var norm=key.replace(/-/g,"_").toLowerCase();return!!FORBIDDEN[norm]||/_token$/.test(norm)||/_secret$/.test(norm)}function secretish(value){return"string"==typeof value&&(EMAIL_RE.test(value)||SECRET_VALUE_RE.test(value))}function retired(value){return"string"==typeof value&&RETIRED_RE.test(value)}function isTs(value){return"string"==typeof value&&TS_RE.test(value)}function ident(value){if("string"!=typeof value)return null;var text=value.trim().toLowerCase();return!IDENT_RE.test(text)||retired(text)||secretish(text)?null:text.slice(0,ID_PREFIX)}function prefixId(value){if("string"!=typeof value)return null;var text=value.trim();return!text||text.length>80||retired(text)||secretish(text)||!WORK_RE.test(text)?null:text.slice(0,ID_PREFIX)}function count(value,limit){return limit=limit||1e5,"number"!=typeof value||!isFinite(value)||Math.floor(value)!==value||value<0?0:value>limit?limit:value}function label(value,limit){if(limit=limit||64,"string"!=typeof value)return null;var text=value.replace(/\s+/g," ").trim();return!text||text.length>limit||!LABEL_RE.test(text)||retired(text)||secretish(text)?null:text}function phaseOf(value){if("string"!=typeof value)return null;var phase=value.trim().toUpperCase();return PHASES[phase]?phase:null}function stripKeys(row){if(!row||"object"!=typeof row||Array.isArray(row))return null;var out={};for(var key in row)Object.prototype.hasOwnProperty.call(row,key)&&!forbiddenKey(key)&&(out[key]=row[key]);return out}function cleanAgent(row){if(!(row=stripKeys(row)))return null;var id=ident(row.id);if(!id)return null;var out={id:id,last_seen:isTs(row.last_seen)?row.last_seen:null,writes_1h:count(row.writes_1h),open_dispatch:count(row.open_dispatch),status:STATUSES[row.status]?row.status:"quiet"},task=workTitle(row.task);task&&(out.task=task);var phase=phaseOf(row.phase);return phase&&(out.phase=phase),out}function cleanWork(row){if(!(row=stripKeys(row)))return null;var id=prefixId(row.id),from=ident(row.from),phase=phaseOf(row.phase);if(!id||!from||!phase)return null;for(var tos=[],list=Array.isArray(row.to)?row.to:[],i=0;i<list.length&&tos.length<6;i++){var dest=ident(list[i]);dest&&tos.indexOf(dest)<0&&tos.push(dest)}var out={id:id,from:from,to:tos,phase:phase,age_min:count(row.age_min,10080)};"number"==typeof row.pr&&row.pr===Math.floor(row.pr)&&row.pr>=1&&row.pr<=1e6&&(out.pr=row.pr);var title=workTitle(row.title);title&&(out.title=title);var lane="string"==typeof row.lane?row.lane.trim().toLowerCase():"";return"cooking"===lane?(out.next=!0,out.lane="cooking"):"backlog"===lane?out.lane="backlog":!0===row.next&&(out.next=!0,out.lane="cooking"),out}function workTitle(value){if("string"!=typeof value)return null;var text=value.replace(/\s+/g," ").trim();return!text||text.length>160||!TITLE_RE.test(text)||retired(text)||secretish(text)||JARGON_RE.test(text)?null:text}function cleanEdge(row){if(!(row=stripKeys(row)))return null;var from=ident(row.from),to=ident(row.to),phase=phaseOf(row.phase);return from&&to&&phase&&isTs(row.ts)?{from:from,to:to,phase:phase,ts:row.ts}:null}function cleanEnv(row){if(!(row=stripKeys(row)))return null;var id=ident(row.id),name=label(row.label);if(!id||!name||!HEALTHS[row.health])return null;var out={id:id,label:name,health:row.health},note=label(row.note,80);return note&&(out.note=note),"number"==typeof row.traffic_pct&&row.traffic_pct===Math.floor(row.traffic_pct)&&row.traffic_pct>=0&&row.traffic_pct<=100&&(out.traffic_pct=row.traffic_pct),out}function cleanCi(row){if(!(row=stripKeys(row)))return null;var repoName=row.repo;if(repoName==="conference"||repoName==="sfdc-24/conference"){var rawName="string"==typeof row.name?row.name.replace(/^\s+|\s+$/g,""):"",pname=/^conference(?: #[1-9][0-9]*)?$/.test(rawName)?rawName:"conference";if(!CONCLUSIONS[row.conclusion]||!isTs(row.ts)||retired(pname)||secretish(pname))return null;return{repo:"conference",conclusion:row.conclusion,name:pname,ts:row.ts}}var name=label(row.name);if(!REPOS[row.repo]||!CONCLUSIONS[row.conclusion]||!name||!isTs(row.ts)||retired(name))return null;var out={repo:row.repo,conclusion:row.conclusion,name:name,ts:row.ts},link="string"==typeof row.url?allowedPublicLink(row.url):null;return link&&!secretish(link)&&(out.url=link),out}function metric(value,lo,hi){if("number"!=typeof value||!isFinite(value)||value<lo||value>hi)return null;var rounded=Math.round(10*value)/10;return rounded===Math.round(rounded)?Math.round(rounded):rounded}function cleanBranch(row){if(!(row=stripKeys(row)))return null;var name="string"==typeof row.name?row.name:"";return!BRANCH_RE.test(name)||retired(name)||secretish(name)||!BRANCH_KINDS[row.kind]?null:{name:name,kind:row.kind,merged:!0===row.merged}}function take(list,cap){return Array.isArray(list)?list.slice(0,cap):[]}
function percentDecode(text) {
  var value = String(text), pass, decoded;
  for (pass = 0; pass < 8; pass++) {
    if (/%(?![0-9A-Fa-f]{2})/.test(value)) return null;
    try { decoded = decodeURIComponent(value); }
    catch (err) { return null; }
    if (decoded === value) return value;
    value = decoded;
  }
  return null;
}
function idnaHost(host) {
  var url;
  if (!host) return null;
  if (/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/.test(host)) return null;
  if (/[\/\\@\s#?:]/.test(host)) return null;
  try { url = new URL("https://" + host); }
  catch (err) { return null; }
  if (url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash) return null;
  return url.hostname;
}
function encodeSegment(segment) {
  return encodeURIComponent(segment).replace(/[!'()*]/g, function (ch) {
    return "%" + ch.charCodeAt(0).toString(16).toUpperCase();
  });
}
function allowedPublicLink(value) {
  var text, schemeMatch, scheme, rest, cut, slash, authority, path, at, host, colon, port, resolved, owner, repo, canon, link, n;
  if (typeof value !== "string") return null;
  text = value.replace(/^\s+|\s+$/g, "").replace(/\\/g, "/");
  if (!text || /[\u0000-\u001f]/.test(text)) return null;
  schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/.exec(text);
  if (!schemeMatch) return null;
  scheme = schemeMatch[1].toLowerCase();
  rest = schemeMatch[2];
  if (rest.slice(0, 2) !== "//") return null;
  rest = rest.slice(2);
  cut = rest.search(/[?#]/);
  if (cut !== -1) rest = rest.slice(0, cut);
  slash = rest.indexOf("/");
  authority = slash === -1 ? rest : rest.slice(0, slash);
  path = slash === -1 ? "" : rest.slice(slash);
  at = authority.lastIndexOf("@");
  if (at !== -1) authority = authority.slice(at + 1);
  if (!authority || authority.charAt(0) === "[") return null;
  host = authority;
  colon = authority.lastIndexOf(":");
  if (colon !== -1) {
    host = authority.slice(0, colon);
    port = authority.slice(colon + 1);
    if (port && !/^[0-9]+$/.test(port)) return null;
  }
  host = percentDecode(host);
  if (!host) return null;
  host = idnaHost(host);
  if (!host) return null;
  if (host.slice(0, 4) === "www.") host = host.slice(4);
  if (scheme !== "https" || host !== "github.com") return null;
  path = percentDecode(path);
  if (path == null) return null;
  resolved = [];
  path.replace(/\\/g, "/").split("/").forEach(function (part) {
    if (part === "" || part === ".") return;
    if (part === "..") { if (resolved.length) resolved.pop(); return; }
    resolved.push(part);
  });
  if (resolved.length < 2) return null;
  owner = resolved[0].toLowerCase();
  repo = resolved[1].toLowerCase();
  if (repo.slice(-4) === ".git") repo = repo.slice(0, -4);
  canon = repo === "sfdc24-site" ? "sfdc24-site" : (repo === "blackboard" ? "Blackboard" : null);
  if (owner !== "sfdc-24" || !canon) return null;
  link = "https://github.com/sfdc-24/" + canon;
  for (n = 2; n < resolved.length; n++) link += "/" + encodeSegment(resolved[n]);
  return link;
}
function scrubUnlistedText(value) {
  var text = String(value).replace(/(?<![A-Za-z0-9])(?:(?:https?|javascript|data|vbscript):|\/\/)[^\s<>"']*/gi, function (found) {
    var end = found.length, link;
    while (end > 0 && ".,);:]".indexOf(found.charAt(end - 1)) !== -1) end--;
    link = allowedPublicLink(found.slice(0, end));
    return link ? link + found.slice(end) : found.slice(end).replace(/[()[\]]/g, "");
  });
  return text.replace(/[ \t]{2,}/g, " ").replace(/ +([.,);:])/g, "$1");
}
function scrubUnlisted(value) {
  var key, list, i, copy;
  if (typeof value === "string") return scrubUnlistedText(value);
  if (Array.isArray(value)) {
    list = [];
    for (i = 0; i < value.length; i++) list.push(scrubUnlisted(value[i]));
    return list;
  }
  if (value && typeof value === "object") {
    copy = {};
    for (key in value) if (Object.prototype.hasOwnProperty.call(value, key)) copy[key] = scrubUnlisted(value[key]);
    return copy;
  }
  return value;
}
function sanitize(raw){if(!raw||"object"!=typeof raw||Array.isArray(raw)||1!==raw.v||!isTs(raw.baked_at))return null;raw=scrubUnlisted(raw);var refresh=120;"number"==typeof raw.refresh_sec&&raw.refresh_sec===Math.floor(raw.refresh_sec)&&(refresh=Math.min(REFRESH_MAX,Math.max(REFRESH_MIN,raw.refresh_sec)));var every="number"==typeof raw.bake_every_min&&raw.bake_every_min===Math.floor(raw.bake_every_min)&&raw.bake_every_min>=1&&raw.bake_every_min<=30?raw.bake_every_min:5,source="sample"===raw.source||"bake"===raw.source?raw.source:"bake",agents=take(raw.agents,CAPS.agents).map(cleanAgent).filter(Boolean),work=take(raw.open_work,CAPS.open_work).map(cleanWork).filter(Boolean),edges=take(raw.edges,CAPS.edges).map(cleanEdge).filter(Boolean),envs=take(raw.envs,CAPS.envs).map(cleanEnv).filter(Boolean),ci=take(raw.ci,CAPS.ci).map(cleanCi).filter(Boolean),branches=take(raw.branches,CAPS.branches).map(cleanBranch).filter(Boolean),statsIn=stripKeys(raw.stats)||{},median=statsIn.median_ack_min,medianOut="number"==typeof median&&isFinite(median)&&median>=0?Math.round(10*median)/10:null;return{v:1,baked_at:raw.baked_at,refresh_sec:refresh,bake_every_min:every,source:source,agents:agents,open_work:work,edges:edges,envs:envs,ci:ci,branches:branches,stats:{rows_sampled:count(statsIn.rows_sampled)||agents.length+work.length+edges.length+ci.length,dispatch_open:count(statsIn.dispatch_open),result_1h:count(statsIn.result_1h),nogo_1h:count(statsIn.nogo_1h),median_ack_min:medianOut,deploy_lead_min:metric(statsIn.deploy_lead_min,0,10080),success_7d_pct:metric(statsIn.success_7d_pct,0,100),error_rate_pct:metric(statsIn.error_rate_pct,0,100)}}}function pick(local,remote){return local?remote?"bake"!==local.source&&"bake"===remote.source?remote:"bake"!==remote.source&&"bake"===local.source||String(local.baked_at)>=String(remote.baked_at)?local:remote:local:remote||null}function resolve(local,remote,had){var snap=pick(local,remote);return snap?{snap:snap,had:!0,empty:!1}:had?{snap:null,had:!0,empty:!1}:{snap:null,had:!1,empty:!0}}function esc(value){return String(null==value?"":value).replace(/[&<>"']/g,(function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]}))}function ageLabel(iso,now){var t=Date.parse(iso);if(!isFinite(t))return"unknown";var min=Math.max(0,Math.round((now-t)/6e4));return min<1?"<1m":min<90?min+"m":Math.round(min/60)+"h"}function noteText(snap){return"Snapshot baked every "+(snap&&snap.bake_every_min?snap.bake_every_min:5)+" minutes. This page polls that file every "+(snap&&snap.refresh_sec?snap.refresh_sec:120)+"s — not a live bus."}function icon(name){return'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+({code:'<path d="M8 9l-4 3 4 3M16 9l4 3-4 3"/>',bulb:'<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3 11c.4.6.8 1.3.9 2h4.2c.1-.7.5-1.4.9-2A6 6 0 0 0 12 3z"/>',eye:'<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>',shield:'<path d="M12 3l7 3v6c0 4.2-2.8 7.2-7 8.8C7.8 19.2 5 16.2 5 12V6l7-3z"/>',target:'<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/>',nodes:'<circle cx="7" cy="8" r="2"/><circle cx="17" cy="8" r="2"/><circle cx="12" cy="16" r="2"/><path d="M8.7 9.2l2.2 5M15.3 9.2l-2.2 5"/>',headset:'<path d="M4 13a8 8 0 0 1 16 0"/><path d="M4 13v5a2 2 0 0 0 2 2h1v-7H6a2 2 0 0 0-2 2zM20 13v5a2 2 0 0 1-2 2h-1v-7h1a2 2 0 0 1 2 2z"/>',cloud:'<path d="M7 18h10a4 4 0 0 0 .3-8 5.5 5.5 0 0 0-10.6 1.6A3.4 3.4 0 0 0 7 18z"/>',globe:'<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c2.2 2.4 3.4 5.2 3.4 8s-1.2 5.6-3.4 8c-2.2-2.4-3.4-5.2-3.4-8s1.2-5.6 3.4-8z"/>',chat:'<path d="M6 17l-2 4 4.2-2H17a4 4 0 0 0 4-4V8a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v7a2 2 0 0 0 2 2z"/>',branch:'<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 8v8M8 12h8"/>',lock:'<rect x="6" y="11" width="12" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',clock:'<circle cx="12" cy="12" r="8"/><path d="M12 8v4.5l3 2"/>',trend:'<path d="M4 16l5-5 3 3 8-8"/><path d="M14 6h6v6"/>',warn:'<path d="M12 4l8 14H4L12 4z"/><path d="M12 10v3.5M12 16.5h.01"/>',pulse:'<path d="M3 12h4l2.2-5 3.6 10L15 12h6"/>',flask:'<path d="M9 3h6M10 3v5.5L5.2 19a2.6 2.6 0 0 0 2.3 3.8h9a2.6 2.6 0 0 0 2.3-3.8L14 8.5V3"/>',cube:'<path d="M12 3l8 4.2v8.2L12 20l-8-4.6V7.2L12 3z"/><path d="M12 11.2l8-4.2M12 11.2v8.6M12 11.2L4 7"/>',check:'<path d="M5 12.5l4.2 4.2L19 7.5"/>'}[name]||"")+"</svg>"}
