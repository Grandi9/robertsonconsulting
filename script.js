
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
const leadFrame = document.getElementById('leadFrame');

// Lead capture runs on Microsoft Forms: responses go to the Website Leads
// Excel file in SharePoint. The form loads only when the pop-up first opens.
function openLeadModal() {
  if (leadFrame && !leadFrame.src) leadFrame.src = leadFrame.dataset.src;
  leadOverlay.hidden = false;
  requestAnimationFrame(() => leadOverlay.classList.add('is-visible'));
  document.body.style.overflow = 'hidden';
  leadClose.focus();
}

function closeLeadModal() {
  leadOverlay.classList.remove('is-visible');
  document.body.style.overflow = '';
  setTimeout(() => { leadOverlay.hidden = true; }, 180);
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
