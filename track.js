// Visitor analytics: sends page views, time on page, scroll depth and key clicks
// to our Cloudflare relay (relay/analytics.js), which adds the visitor's
// approximate location. Stores nothing in the browser: no cookies, no
// localStorage, so no consent banner is needed.
(() => {
  const host = location.hostname;
  if (!/(^|\.)robertsonconsulting\.ai$/.test(host) && host !== 'localhost') return;

  const ENDPOINT = 'https://robertson-lead-relay.robertsonconsulting.workers.dev/t';
  const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(16).slice(2);

  const send = (data, beacon) => {
    const body = JSON.stringify({ id, ...data });
    try {
      if (beacon && navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, body)) return;
      fetch(ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }).catch(() => {});
    } catch {}
  };

  const params = new URLSearchParams(location.search);
  const utm = {};
  ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(k => { if (params.get(k)) utm[k] = params.get(k); });

  send({
    type: 'view',
    path: location.pathname,
    title: document.title,
    referrer: document.referrer,
    language: navigator.language,
    screen: `${screen.width}x${screen.height}`,
    viewport: `${innerWidth}x${innerHeight}`,
    webdriver: !!navigator.webdriver,
    ...utm,
  });

  // Time the tab is actually visible, and the deepest point scrolled to.
  let engagedMs = 0;
  let visibleSince = document.visibilityState === 'visible' ? Date.now() : null;
  let maxScroll = 0;
  const measureScroll = () => {
    const doc = document.documentElement;
    const seen = (scrollY + innerHeight) / Math.max(1, doc.scrollHeight);
    maxScroll = Math.max(maxScroll, Math.min(100, Math.round(seen * 100)));
  };
  addEventListener('scroll', measureScroll, { passive: true });
  addEventListener('load', measureScroll);
  measureScroll();

  const flush = () => {
    if (visibleSince) { engagedMs += Date.now() - visibleSince; visibleSince = null; }
    send({ type: 'leave', engaged: Math.round(engagedMs / 1000), scroll: maxScroll }, true);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
    else visibleSince = Date.now();
  });
  addEventListener('pagehide', flush);

  // Key actions. window.rcTrack lets script.js record a sent call request.
  const event = (name, label) => send({ type: 'event', name, label, path: location.pathname }, true);
  window.rcTrack = event;

  const labelOf = el => (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  document.addEventListener('click', e => {
    const el = e.target.closest('a, button');
    if (!el) return;
    if (el.classList.contains('js-open-lead')) return event('lead_open', labelOf(el));
    const href = el.getAttribute('href') || '';
    if (href.startsWith('mailto:')) return event('email_click', href.slice(7).split('?')[0]);
    if (href.startsWith('tel:')) return event('phone_click', href.slice(4));
    if (el.tagName === 'A' && el.host && el.host !== location.host) return event('outbound_click', el.href.slice(0, 200));
    if (el.classList.contains('btn') || el.classList.contains('nav-cta')) return event('cta_click', labelOf(el));
  }, { capture: true });
})();
