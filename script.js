
const navToggle = document.getElementById('navToggle');
const nav = document.getElementById('nav');

navToggle.addEventListener('click', () => {
  const isOpen = nav.classList.toggle('open');
  navToggle.setAttribute('aria-expanded', isOpen);
});

nav.querySelectorAll('a, button').forEach(link => {
  link.addEventListener('click', () => {
    nav.classList.remove('open');
    navToggle.setAttribute('aria-expanded', 'false');
  });
});

const siteHeader = document.querySelector('.site-header');
const onScroll = () => siteHeader.classList.toggle('is-scrolled', window.scrollY > 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

const motionOk = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (motionOk && 'IntersectionObserver' in window) {
  document.documentElement.classList.add('js-reveal');
  const reveal = (el) => {
    if (!el.classList.contains('reveal') || el.classList.contains('is-in')) return;
    el.classList.add('is-in');
    revealObserver.unobserve(el);
    // Drop the reveal styles once done so each element's own hover
    // transitions apply again.
    setTimeout(() => {
      el.classList.remove('reveal', 'is-in');
      el.style.transitionDelay = '';
    }, 800);
  };
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      // Also reveal anything already scrolled past (fast scrolls and nav
      // jumps can skip an element without it ever intersecting).
      if (entry.isIntersecting || entry.boundingClientRect.top < 0) reveal(entry.target);
    });
  }, { rootMargin: '0px 0px -8% 0px' });
  const revealEls = document.querySelectorAll('.stat, .pain, .tile, .industry-tile, .result, .step, .faq details');
  revealEls.forEach((el, i) => {
    el.classList.add('reveal');
    el.style.transitionDelay = `${(i % 4) * 60}ms`;
    revealObserver.observe(el);
  });
  // Safety net: on any scroll, reveal everything above the bottom of the screen.
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      revealEls.forEach(el => { if (el.getBoundingClientRect().top < window.innerHeight) reveal(el); });
      ticking = false;
    });
  }, { passive: true });
}

const leadOverlay = document.getElementById('leadOverlay');
const leadClose = document.getElementById('leadClose');
const leadForm = document.getElementById('leadForm');
const leadFormState = document.getElementById('leadFormState');
const leadSuccessState = document.getElementById('leadSuccessState');

function openLeadModal() {
  leadOverlay.hidden = false;
  requestAnimationFrame(() => leadOverlay.classList.add('is-visible'));
  document.body.style.overflow = 'hidden';
  document.getElementById('leadName').focus();
}

function closeLeadModal() {
  leadOverlay.classList.remove('is-visible');
  document.body.style.overflow = '';
  setTimeout(() => {
    leadOverlay.hidden = true;
    leadForm.reset();
    leadError.hidden = true;
    leadForm.querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
    leadFormState.hidden = false;
    leadSuccessState.hidden = true;
  }, 180);
}

document.querySelectorAll('.js-open-lead').forEach(btn => {
  btn.addEventListener('click', openLeadModal);
});

leadClose.addEventListener('click', closeLeadModal);

leadOverlay.addEventListener('click', (e) => {
  if (e.target === leadOverlay) closeLeadModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !leadOverlay.hidden) closeLeadModal();
});

// Submissions go to a small Cloudflare relay (see relay/worker.js), which saves
// them to the company Microsoft Form; its responses sync to an Excel file in
// SharePoint. If saving fails, the visitor is offered email instead.
const LEAD_ENDPOINT = 'https://robertson-lead-relay.robertsonconsulting.workers.dev';

const leadError = document.getElementById('leadError');

leadForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const fields = ['leadName', 'leadCompany', 'leadEmail'].map(id => document.getElementById(id));
  const invalid = fields.filter(el => !el.value.trim() || !el.checkValidity());
  fields.forEach(el => el.classList.toggle('is-invalid', invalid.includes(el)));
  leadError.textContent = 'Please add your name, company, and a valid email.';
  leadError.hidden = invalid.length === 0;
  if (invalid.length) {
    invalid[0].focus();
    return;
  }

  const submitBtn = leadForm.querySelector('button[type="submit"]');
  const btnLabel = submitBtn.textContent;
  submitBtn.disabled = true;
  submitBtn.textContent = 'Sending\u2026';

  const payload = {
    name: document.getElementById('leadName').value.trim(),
    company: document.getElementById('leadCompany').value.trim(),
    email: document.getElementById('leadEmail').value.trim(),
    message: document.getElementById('leadMessage').value.trim(),
    website: (document.getElementById('leadWebsite') || {}).value || '',
    page: location.pathname
  };

  try {
    // text/plain keeps this a "simple" request, so no CORS preflight is needed.
    const res = await fetch(LEAD_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error('save failed');
    leadFormState.hidden = true;
    leadSuccessState.hidden = false;
    if (window.rcTrack) window.rcTrack('lead_submit');
  } catch {
    leadError.innerHTML = 'Something went wrong sending your request. Please email <a href="mailto:info@robertsonconsulting.ai?subject=Free%20AI%20Opportunity%20Call">info@robertsonconsulting.ai</a> and we&rsquo;ll get right back to you.';
    leadError.hidden = false;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = btnLabel;
  }
});
