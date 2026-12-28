// Visitor analytics for robertsonconsulting.ai.
//
// The site's track.js posts page views, engagement and a few click events to /t.
// Location comes from Cloudflare (request.cf), which looks it up from the IP.
// Nothing is stored in the visitor's browser (no cookies, no localStorage) and
// raw IPs are never saved: visitor_id is a salted hash that changes every day.
//
// /stats shows a password-protected report; /stats.csv downloads the raw views.
// Secrets (set with `npx wrangler@4 secret put NAME`): STATS_USER, STATS_PASSWORD, SALT.

const EVENT_NAMES = new Set([
  "lead_open", "lead_submit", "cta_click", "outbound_click", "email_click", "phone_click",
]);

const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|pingdom|uptime|monitor|curl|wget|python|axios|node-fetch|go-http/i;

const s = (v, max = 300) => {
  const t = String(v ?? "").trim().slice(0, max);
  return t || null;
};
const int = (v, lo, hi) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null;
};

function parseUA(ua) {
  const browser =
    /Edg\//.test(ua) ? "Edge" :
    /OPR\/|Opera/.test(ua) ? "Opera" :
    /SamsungBrowser/.test(ua) ? "Samsung Internet" :
    /Firefox\//.test(ua) ? "Firefox" :
    /CriOS|Chrome\//.test(ua) ? "Chrome" :
    /Safari\//.test(ua) ? "Safari" : "Other";
  const os =
    /iPhone|iPad|iPod/.test(ua) ? "iOS" :
    /Android/.test(ua) ? "Android" :
    /Windows/.test(ua) ? "Windows" :
    /Mac OS X|Macintosh/.test(ua) ? "macOS" :
    /CrOS/.test(ua) ? "ChromeOS" :
    /Linux/.test(ua) ? "Linux" : "Other";
  const device =
    /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? "tablet" :
    /Mobi|iPhone|Android/.test(ua) ? "mobile" : "desktop";
  return { browser, os, device };
}

export async function visitorId(env, ip, ua, day) {
  const data = new TextEncoder().encode(`${env.SALT || "unset"}|${day}|${ip}|${ua}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].slice(0, 8).map(b => b.toString(16).padStart(2, "0")).join("");
}

// "/index.html" and "/" are the same page.
const normPath = p => { const v = s(p); return v && v.replace(/(^|\/)index\.html$/, "$1"); };

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return null; }
}

// ---------- /t : record ----------

export async function handleTrack(request, env, ctx, allowedOrigins) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Origin": allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    "Vary": "Origin",
  };
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST" || !allowedOrigins.includes(origin)) {
    return new Response(null, { status: 403, headers });
  }

  let d;
  try { d = JSON.parse(await request.text()); } catch { return new Response(null, { status: 400, headers }); }

  const now = new Date();
  const ts = now.toISOString();
  const day = ts.slice(0, 10);
  const ua = request.headers.get("User-Agent") || "";
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const vid = await visitorId(env, ip, ua, day);
  const viewId = s(d.id, 40);

  const work = (async () => {
    if (d.type === "view" && viewId) {
      const cf = request.cf || {};
      const { browser, os, device } = parseUA(ua);
      const referrer = s(d.referrer, 500);
      const refHost = hostOf(referrer);
      await env.DB.prepare(
        `INSERT OR IGNORE INTO views (id, ts, day, visitor_id, path, title, referrer, ref_host,
          utm_source, utm_medium, utm_campaign, utm_term, utm_content,
          country, region, region_code, city, postal_code, metro_code, timezone, latitude, longitude,
          as_org, asn, colo, browser, os, device, user_agent, language, screen, viewport, is_bot)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).bind(
        viewId, ts, day, vid, normPath(d.path), s(d.title), referrer,
        refHost === "robertsonconsulting.ai" ? null : refHost,
        s(d.utm_source, 100), s(d.utm_medium, 100), s(d.utm_campaign, 150), s(d.utm_term, 150), s(d.utm_content, 150),
        s(cf.country, 10), s(cf.region, 100), s(cf.regionCode, 10), s(cf.city, 100), s(cf.postalCode, 20),
        s(cf.metroCode, 10), s(cf.timezone, 60),
        Number.isFinite(Number(cf.latitude)) ? Number(cf.latitude) : null,
        Number.isFinite(Number(cf.longitude)) ? Number(cf.longitude) : null,
        s(cf.asOrganization, 200), Number.isFinite(cf.asn) ? cf.asn : null, s(cf.colo, 10),
        browser, os, device, s(ua, 400), s(d.language, 20), s(d.screen, 20), s(d.viewport, 20),
        BOT_RE.test(ua) || d.webdriver ? 1 : 0
      ).run();
    } else if (d.type === "leave" && viewId) {
      await env.DB.prepare(
        `UPDATE views SET engaged_sec = MAX(COALESCE(engaged_sec, 0), ?),
                          scroll_pct  = MAX(COALESCE(scroll_pct, 0), ?)
         WHERE id = ?`
      ).bind(int(d.engaged, 0, 86400) ?? 0, int(d.scroll, 0, 100) ?? 0, viewId).run();
    } else if (d.type === "event" && EVENT_NAMES.has(d.name)) {
      await env.DB.prepare(
        `INSERT INTO events (ts, day, view_id, visitor_id, name, label, path) VALUES (?,?,?,?,?,?,?)`
      ).bind(ts, day, viewId, vid, d.name, s(d.label, 200), normPath(d.path)).run();
    }
  })();
  ctx.waitUntil(work.catch(err => console.error("track failed", err)));
  return new Response(null, { status: 204, headers });
}

// ---------- /stats : report ----------

async function authorized(request, env) {
  const auth = request.headers.get("Authorization") || "";
  if (!env.STATS_PASSWORD || !auth.startsWith("Basic ")) return false;
  let user = "", pass = "";
  try {
    const [u, ...rest] = new TextDecoder().decode(Uint8Array.from(atob(auth.slice(6)), c => c.charCodeAt(0))).split(":");
    user = u; pass = rest.join(":");
  } catch { return false; }
  const enc = new TextEncoder();
  const same = async (x, y) => {
    const [a, b] = await Promise.all([x, y].map(v => crypto.subtle.digest("SHA-256", enc.encode(v))));
    return crypto.subtle.timingSafeEqual(a, b);
  };
  // STATS_USER is optional: when it isn't set, any username is accepted.
  const userOk = env.STATS_USER ? await same(user, env.STATS_USER) : true;
  const passOk = await same(pass, env.STATS_PASSWORD);
  return userOk && passOk;
}

const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export async function handleStats(request, env) {
  if (!env.STATS_PASSWORD) {
    return new Response("Stats password not set yet. Run: npx wrangler@4 secret put STATS_PASSWORD", { status: 503 });
  }
  if (!(await authorized(request, env))) {
    return new Response("Sign in required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="Robertson site stats", charset="UTF-8"' },
    });
  }

  const url = new URL(request.url);
  const days = int(url.searchParams.get("days"), 1, 3650) ?? 30;
  const since = new Date(Date.now() - (days - 1) * 86400000).toISOString().slice(0, 10);
  const includeBots = url.searchParams.get("bots") === "1";
  const where = `day >= ?1${includeBots ? "" : " AND is_bot = 0"}`;
  const noStore = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

  if (url.pathname === "/stats.csv") {
    const { results } = await env.DB.prepare(`SELECT * FROM views WHERE ${where} ORDER BY ts DESC`).bind(since).all();
    const cols = results.length ? Object.keys(results[0]) : ["id"];
    const cell = v => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const csv = [cols.join(","), ...results.map(r => cols.map(c => cell(r[c])).join(","))].join("\n");
    return new Response(csv, {
      headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8",
                 "Content-Disposition": `attachment; filename="site-views-${since}.csv"` },
    });
  }

  const q = (sql) => env.DB.prepare(sql).bind(since);
  const top = (expr, n = 15) =>
    q(`SELECT ${expr} AS k, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors
       FROM views WHERE ${where} GROUP BY k ORDER BY views DESC LIMIT ${n}`);

  const [totals, leads, daily, states, cities, orgs, pages, refs, utm, devices, browsers, countries, events, recent] =
    (await env.DB.batch([
      q(`SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_id || day) AS visitors,
                ROUND(AVG(engaged_sec)) AS avg_sec, ROUND(AVG(scroll_pct)) AS avg_scroll
         FROM views WHERE ${where}`),
      q(`SELECT COUNT(*) AS n FROM events WHERE day >= ?1 AND name = 'lead_submit'`),
      q(`SELECT day AS k, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors
         FROM views WHERE ${where} GROUP BY day ORDER BY day`),
      top(`COALESCE(region, '(unknown)') || CASE WHEN country IS NOT NULL AND country <> 'US' THEN ', ' || country ELSE '' END`, 20),
      top(`COALESCE(city, '(unknown)') || COALESCE(', ' || COALESCE(region_code, region), '')`, 25),
      top(`COALESCE(as_org, '(unknown)')`, 25),
      top(`COALESCE(path, '/')`),
      top(`COALESCE(ref_host, '(direct / none)')`),
      top(`COALESCE(utm_source, '-') || ' / ' || COALESCE(utm_medium, '-') || ' / ' || COALESCE(utm_campaign, '-')`),
      top(`device`), top(`browser || ' on ' || os`), top(`COALESCE(country, '(unknown)')`),
      q(`SELECT name || COALESCE(': ' || label, '') AS k, COUNT(*) AS views, COUNT(DISTINCT visitor_id) AS visitors
         FROM events WHERE day >= ?1 GROUP BY k ORDER BY views DESC LIMIT 25`),
      q(`SELECT ts, visitor_id, path, title, city, region, country, as_org, ref_host, utm_source, utm_campaign,
                device, browser, os, engaged_sec, scroll_pct, is_bot,
                (SELECT GROUP_CONCAT(e.name || COALESCE(': ' || e.label, ''), ' | ')
                   FROM events e WHERE e.view_id = views.id) AS actions
         FROM views WHERE ${where} ORDER BY ts DESC LIMIT 10000`),
    ])).map(r => r.results);

  const t = totals[0] || {};
  const table = (title, rows, label, note = "") => {
    const max = Math.max(1, ...rows.map(r => r.views));
    return `<section><h2>${esc(title)}</h2>${note ? `<p class="note">${esc(note)}</p>` : ""}
      <table><thead><tr><th>${esc(label)}</th><th class="n">Views</th><th class="n">Visitors</th></tr></thead><tbody>
      ${rows.length ? rows.map(r => `<tr><td><div class="bar" style="width:${(r.views / max) * 100}%"></div><span>${esc(r.k)}</span></td>
        <td class="n">${r.views}</td><td class="n">${r.visitors}</td></tr>`).join("") : `<tr><td colspan="3" class="empty">No data yet</td></tr>`}
      </tbody></table></section>`;
  };
  const fmtSec = sec => (sec == null ? "–" : sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`);
  const ranges = [1, 7, 30, 90, 365].map(n =>
    `<a href="?days=${n}${includeBots ? "&bots=1" : ""}" class="${n === days ? "on" : ""}">${n === 1 ? "Today" : `${n} days`}</a>`).join("");

  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Site stats · robertsonconsulting.ai</title>
<style>
  body{font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:0;background:#f6f7f6;color:#1d2420}
  header{background:#fff;border-bottom:1px solid #e3e6e4;padding:18px 28px;display:flex;flex-wrap:wrap;gap:16px;align-items:center;justify-content:space-between}
  h1{font-size:18px;margin:0} h2{font-size:14px;margin:0 0 10px}
  .ranges a{padding:5px 10px;border-radius:6px;color:#1d2420;text-decoration:none;margin-left:4px;border:1px solid #e3e6e4}
  .ranges a.on{background:#1f7a4d;color:#fff;border-color:#1f7a4d}
  main{padding:24px 28px;max-width:1400px;margin:0 auto}
  .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:20px}
  .kpi{background:#fff;border:1px solid #e3e6e4;border-radius:10px;padding:14px 16px}
  .kpi b{display:block;font-size:24px} .kpi small{color:#5d6862}
  .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:16px}
  section{background:#fff;border:1px solid #e3e6e4;border-radius:10px;padding:16px;overflow:auto}
  table{width:100%;border-collapse:collapse} th,td{text-align:left;padding:5px 6px;border-bottom:1px solid #f0f2f1;white-space:nowrap}
  th{color:#5d6862;font-weight:600;font-size:12px} .n{text-align:right;font-variant-numeric:tabular-nums}
  td{position:relative} td span{position:relative} .bar{position:absolute;left:0;top:3px;bottom:3px;background:#e2f1e9;border-radius:3px}
  .empty,.note{color:#8a948f} .note{margin:-4px 0 10px;font-size:12px}
  .wide{grid-column:1/-1} .chart{display:flex;align-items:flex-end;gap:3px;height:120px}
  .chart div{flex:1;background:#1f7a4d;border-radius:3px 3px 0 0;min-height:1px}
  footer{color:#8a948f;font-size:12px;padding:0 28px 28px;max-width:1400px;margin:0 auto}
  a{color:#1f7a4d}
  .tools{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:8px}
  tr.filters th{padding:4px 3px 8px} tr.filters input{width:100%;min-width:70px;box-sizing:border-box;padding:5px 7px;border:1px solid #cfd5d2;border-radius:6px;font:inherit;font-size:12px;font-weight:400}
  tr.filters input.on{border-color:#1f7a4d;background:#f0f8f3}
  .tools label{color:#5d6862;font-size:13px} button{font:inherit;padding:6px 12px;border:1px solid #cfd5d2;border-radius:7px;background:#fff;cursor:pointer}
  button:disabled{opacity:.4;cursor:default} th.sort{cursor:pointer;user-select:none} th.sort:hover{color:#1f7a4d}
  td.act{color:#1f7a4d;font-weight:500} .pager{display:flex;gap:12px;align-items:center;justify-content:flex-end;margin-top:10px;color:#5d6862}
</style></head><body>
<header><h1>robertsonconsulting.ai · visitors</h1>
  <div class="ranges">${ranges} <a href="/stats.csv?days=${days}${includeBots ? "&bots=1" : ""}">Download CSV</a></div></header>
<main>
  <div class="kpis">
    <div class="kpi"><small>Page views</small><b>${t.views ?? 0}</b></div>
    <div class="kpi"><small>Visitors</small><b>${t.visitors ?? 0}</b></div>
    <div class="kpi"><small>Avg time on page</small><b>${fmtSec(t.avg_sec)}</b></div>
    <div class="kpi"><small>Avg scroll depth</small><b>${t.avg_scroll == null ? "–" : t.avg_scroll + "%"}</b></div>
    <div class="kpi"><small>Call requests sent</small><b>${leads[0]?.n ?? 0}</b></div>
  </div>
  <div class="grid">
    <section class="wide"><h2>Views per day</h2>
      <div class="chart">${daily.map(r => `<div title="${esc(r.k)}: ${r.views} views, ${r.visitors} visitors" style="height:${(r.views / Math.max(1, ...daily.map(x => x.views))) * 100}%"></div>`).join("") || '<span class="empty">No data yet</span>'}</div></section>
    ${table("States / regions", states, "State")}
    ${table("Cities", cities, "City")}
    ${table("Companies & networks", orgs, "Network owner", "Who owns the visitor's internet connection: usually an ISP (Comcast, Verizon), but on an office network it is often the company itself.")}
    ${table("Pages", pages, "Page")}
    ${table("Where they came from", refs, "Referrer")}
    ${table("Campaigns (UTM)", utm, "Source / medium / campaign", "Add ?utm_source=linkedin&utm_campaign=jan-post to links you share to see them here.")}
    ${table("Clicks & actions", events, "Action")}
    ${table("Devices", devices, "Device")}
    ${table("Browsers", browsers, "Browser")}
    ${table("Countries", countries, "Country")}
    <section class="wide" id="all"><h2>All page views <span class="note" id="count"></span></h2>
      <div class="tools">
        <label><input type="checkbox" id="onlyActions"> Only views with clicks/actions</label>
        <button id="clear" type="button">Clear all filters</button>
      </div>
      <p class="note">Type in the box under any column to filter it (e.g. "georgia" under State). On Time on page and Scroll you can type &gt;60 or &lt;10. Click a column name to sort. Click a visitor ID to see everything that visitor did that day.</p>
      <table id="views"><thead><tr></tr><tr class="filters"></tr></thead><tbody></tbody></table>
      <div class="pager"><button id="prev" type="button">‹ Prev</button><span id="pageInfo"></span><button id="next" type="button">Next ›</button></div>
    </section>
  </div>
</main>
<footer>Location is looked up from the visitor's IP address: state is usually right, city is approximate, and VPN or corporate traffic shows the network's location.
Visitors are counted per day (the anonymous visitor ID resets daily). Bots are ${includeBots ? `included · <a href="?days=${days}">hide bots</a>` : `hidden · <a href="?days=${days}&bots=1">show bots</a>`}.</footer>
<script id="data" type="application/json">${JSON.stringify(recent).replace(/</g, "\\u003c")}</script>
<script>
(() => {
  const rows = JSON.parse(document.getElementById('data').textContent);
  const fmtSec = s => s == null ? '–' : s >= 60 ? Math.floor(s / 60) + 'm ' + (s % 60) + 's' : s + 's';
  const fmtTs = ts => new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  rows.forEach(r => {
    r.from = r.utm_source ? r.utm_source + ' (utm' + (r.utm_campaign ? ': ' + r.utm_campaign : '') + ')' : (r.ref_host || 'direct');
    r.dev = (r.device || '') + ' · ' + (r.browser || '') + (r.is_bot ? ' · bot' : '');
    r.when = fmtTs(r.ts);
    r.vid = (r.visitor_id || '').slice(0, 6);
  });
  const cols = [
    ['ts', 'Time', r => r.when], ['vid', 'Visitor', r => r.vid], ['path', 'Page', r => r.path],
    ['actions', 'Actions', r => r.actions || ''], ['city', 'City', r => r.city], ['region', 'State', r => r.region],
    ['country', 'Country', r => r.country], ['as_org', 'Network', r => r.as_org], ['from', 'From', r => r.from],
    ['dev', 'Device', r => r.dev], ['engaged_sec', 'Time on page', r => fmtSec(r.engaged_sec), 'n'],
    ['scroll_pct', 'Scroll', r => r.scroll_pct == null ? '–' : r.scroll_pct + '%', 'n'],
  ];
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let sortKey = 'ts', dir = -1, page = 0;
  const PER = 100;
  const head = document.querySelector('#views thead tr');
  const filterRow = document.querySelector('#views thead tr.filters');
  head.innerHTML = cols.map(([k, label, , cls]) => '<th data-k="' + k + '" class="sort ' + (cls || '') + '">' + label + '<i></i></th>').join('');
  filterRow.innerHTML = cols.map(([k, , , cls]) => '<th><input type="search" data-k="' + k + '" placeholder="' + (cls ? '>60' : 'Filter') + '" autocomplete="off"></th>').join('');
  const inputs = [...filterRow.querySelectorAll('input')];
  head.addEventListener('click', e => {
    const th = e.target.closest('th'); if (!th) return;
    const k = th.dataset.k;
    dir = sortKey === k ? -dir : (k === 'ts' || k === 'engaged_sec' || k === 'scroll_pct' ? -1 : 1);
    sortKey = k; page = 0; render();
  });
  const cmp = (a, b) => {
    const x = a[sortKey], y = b[sortKey];
    if (x == null || x === '') return 1; if (y == null || y === '') return -1;
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
  };
  // Text columns: "contains". Number columns: >60, <10, >=, <=, or contains.
  const matcher = (k, f, raw) => {
    const v = raw.trim().toLowerCase();
    if (!v) return null;
    const m = v.match(/^([<>]=?)(.+)$/);
    if (m && (k === 'engaged_sec' || k === 'scroll_pct') && !isNaN(Number(m[2]))) {
      const n = Number(m[2]);
      return r => r[k] != null && (m[1] === '>' ? r[k] > n : m[1] === '<' ? r[k] < n : m[1] === '>=' ? r[k] >= n : r[k] <= n);
    }
    return r => String(f(r) ?? '').toLowerCase().includes(v);
  };
  function render() {
    const tests = inputs.map(inp => { const c = cols.find(c => c[0] === inp.dataset.k); return matcher(c[0], c[2], inp.value); }).filter(Boolean);
    inputs.forEach(inp => inp.classList.toggle('on', !!inp.value.trim()));
    const only = $('onlyActions').checked;
    const list = rows.filter(r => (!only || r.actions) && tests.every(t => t(r))).sort(cmp);
    const pages = Math.max(1, Math.ceil(list.length / PER));
    page = Math.min(page, pages - 1);
    $('count').textContent = list.length === rows.length ? '(' + rows.length + ')' : '(' + list.length + ' of ' + rows.length + ')';
    head.querySelectorAll('th').forEach(th => th.querySelector('i').textContent = th.dataset.k === sortKey ? (dir < 0 ? ' ▼' : ' ▲') : '');
    document.querySelector('#views tbody').innerHTML = list.slice(page * PER, page * PER + PER).map(r =>
      '<tr>' + cols.map(([k, , f, cls]) => k === 'vid'
        ? '<td><a href="#all" class="vid" data-v="' + esc(r.vid) + '"><code>' + esc(r.vid) + '</code></a></td>'
        : '<td class="' + (cls || '') + (k === 'actions' ? ' act' : '') + '">' + esc(f(r)) + '</td>').join('') + '</tr>'
    ).join('') || '<tr><td colspan="' + cols.length + '" class="empty">No matching views</td></tr>';
    $('pageInfo').textContent = 'Page ' + (page + 1) + ' of ' + pages;
    $('prev').disabled = page === 0; $('next').disabled = page >= pages - 1;
  }
  filterRow.addEventListener('input', () => { page = 0; render(); });
  $('onlyActions').addEventListener('change', () => { page = 0; render(); });
  $('clear').addEventListener('click', () => { inputs.forEach(i => i.value = ''); $('onlyActions').checked = false; page = 0; render(); });
  $('prev').addEventListener('click', () => { page--; render(); });
  $('next').addEventListener('click', () => { page++; render(); });
  document.querySelector('#views tbody').addEventListener('click', e => {
    const a = e.target.closest('.vid'); if (!a) return;
    inputs.forEach(i => i.value = i.dataset.k === 'vid' ? a.dataset.v : '');
    sortKey = 'ts'; dir = 1; page = 0; render();
  });
  render();
})();
</script>
</body></html>`;
  return new Response(html, { headers: { ...noStore, "Content-Type": "text/html; charset=utf-8" } });
}
