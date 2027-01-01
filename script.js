/* ==========================================================================
   Configurações do Casamento
   ========================================================================== */
// Data oficial: 04 de setembro de 2027 · Chegada sugerida 16h30 · Cerimônia 17h
const DATA_ISO_CASAMENTO = '2027-09-04T17:00:00-03:00';
// Opcional: caminho para substituir a foto principal do Hero (ex.: 'images/pre-wedding.jpg').
const FOTO_PRE_WEDDING = '';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

/* ==========================================================================
   Áudio Ambiente
   ========================================================================== */
function setUpMusic() {
  const audio = document.getElementById('weddingMusic');
  const toggle = document.getElementById('musicToggle');
  if (!audio || !toggle) return;

  function setPlaying(playing) {
    toggle.setAttribute('aria-pressed', String(playing));
    toggle.setAttribute('aria-label', playing ? 'Pausar música' : 'Tocar música');
  }

  function play() {
    try {
      if (audio.ended) audio.currentTime = 0;
      audio.play()?.catch(() => setPlaying(false));
    } catch {
      setPlaying(false);
    }
  }

  audio.addEventListener('playing', () => setPlaying(!audio.paused && !audio.ended && !audio.error));
  ['pause', 'ended', 'error'].forEach((ev) => audio.addEventListener(ev, () => setPlaying(false)));

  toggle.addEventListener('click', () => {
    if (audio.paused || audio.ended) play();
    else audio.pause();
  });
}

/* ==========================================================================
   Barra de Progresso de Leitura
   ========================================================================== */
function setUpScrollProgress() {
  const bar = document.getElementById('scrollProgress');
  if (!bar) return;

  let ticking = false;
  function update() {
    ticking = false;
    const doc = document.documentElement;
    const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
    const ratio = Math.min(1, Math.max(0, window.scrollY / scrollable));
    bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
  }

  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  update();
}

/* ==========================================================================
   Slideshow Cinematográfico do Hero
   ========================================================================== */
function setUpHeroSlideshow() {
  const primaryImg = document.getElementById('heroPrimaryPhoto');
  if (primaryImg && FOTO_PRE_WEDDING) primaryImg.src = FOTO_PRE_WEDDING;

  const slides = Array.from(document.querySelectorAll('.hero-slide'));
  if (slides.length < 2 || reducedMotion.matches) return;

  let index = 0;
  window.setInterval(() => {
    if (document.hidden) return;
    slides[index].classList.remove('is-active');
    index = (index + 1) % slides.length;
    const img = slides[index].querySelector('img');
    if (img) {
      img.style.animation = 'none';
      void img.offsetWidth;
      img.style.animation = '';
    }
    slides[index].classList.add('is-active');
  }, 6500);
}

/* ==========================================================================
   Contagem Regressiva com React Bits <Counter /> (04/09/2027 · 17h)
   ========================================================================== */
function computeCalendarRemaining(target, now = new Date()) {
  if (target <= now) {
    return { done: true, months: 0, days: 0, hours: 0, minutes: 0, seconds: 0 };
  }

  let months =
    (target.getFullYear() - now.getFullYear()) * 12 +
    (target.getMonth() - now.getMonth());

  let anchor = new Date(now.getTime());
  anchor.setMonth(anchor.getMonth() + months);

  if (anchor > target) {
    months -= 1;
    anchor = new Date(now.getTime());
    anchor.setMonth(anchor.getMonth() + months);
  }

  const diffSec = Math.max(0, Math.floor((target.getTime() - anchor.getTime()) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;

  return { done: false, months: Math.max(0, months), days, hours, minutes, seconds };
}

function setUpCountdown() {
  const container = document.getElementById('countdown');
  if (!container || !DATA_ISO_CASAMENTO) return;

  const target = new Date(DATA_ISO_CASAMENTO);
  if (Number.isNaN(target.getTime())) return;

  const units = [
    { key: 'months', singular: 'Mês', plural: 'Meses' },
    { key: 'days', singular: 'Dia', plural: 'Dias' },
    { key: 'hours', singular: 'Hora', plural: 'Horas' },
    { key: 'minutes', singular: 'Minuto', plural: 'Minutos' },
    { key: 'seconds', singular: 'Segundo', plural: 'Segundos' },
  ];

  const initial = computeCalendarRemaining(target);
  if (initial.done) {
    container.innerHTML =
      '<div class="count-unit"><span class="count-mount">É hoje!</span><span class="count-label">16h30 · Cerimônia às 17h</span></div>';
    return;
  }

  const instances = {};
  const labelNodes = {};
  const lastValues = {};
  const factory = typeof window.createRollingCounter === 'function' ? window.createRollingCounter : null;

  units.forEach(({ key, singular, plural }) => {
    const unitEl = container.querySelector(`[data-unit="${key}"]`);
    const mount = unitEl?.querySelector('.count-mount');
    const label = unitEl?.querySelector('[data-label]');
    if (!mount) return;

    const val = initial[key];
    lastValues[key] = val;
    labelNodes[key] = label;
    if (label) label.textContent = val === 1 ? singular : plural;

    if (factory) {
      instances[key] = factory(mount, {
        value: val,
        locale: 'pt-BR',
        minDigits: 2,
        direction: 'down',
        duration: 0.72,
        bounce: 0.2,
        stagger: 0.04,
        motionBlur: true,
        intro: true,
        fade: 0.3,
        fontSize: 'inherit',
        fontWeight: 300,
        textColor: 'inherit',
        tabular: true,
      });
    } else {
      mount.textContent = String(val).padStart(2, '0');
    }
  });

  window.setInterval(() => {
    if (document.hidden) return;
    const rem = computeCalendarRemaining(target);
    units.forEach(({ key, singular, plural }) => {
      const val = rem[key];
      if (val === lastValues[key]) return;
      lastValues[key] = val;
      if (labelNodes[key]) labelNodes[key].textContent = val === 1 ? singular : plural;
      if (instances[key]) {
        instances[key].update(val);
      } else {
        const mount = container.querySelector(`[data-unit="${key}"] .count-mount`);
        if (mount) mount.textContent = String(val).padStart(2, '0');
      }
    });
  }, 1000);
}

/* ==========================================================================
   Navegação, Alternância de Tema do Header e Menu Mobile Translúcido
   ========================================================================== */
function setUpNavigation() {
  const header = document.getElementById('siteHeader');
  const menuToggle = document.getElementById('menuToggle');
  const mobileMenu = document.getElementById('mobileMenu');
  const menuClose = document.getElementById('menuClose');
  const navLinks = Array.from(document.querySelectorAll('[data-nav]'));
  const themedSections = Array.from(document.querySelectorAll('[data-header-theme]'));

  function setActiveNav(id) {
    navLinks.forEach((link) => {
      link.classList.toggle('is-active', link.dataset.nav === id);
    });
  }

  if (themedSections.length && header) {
    function updateHeaderAndSpy() {
      const probeY = Math.min(80, window.innerHeight * 0.14);
      header.classList.toggle('is-scrolled', window.scrollY > 28);

      let currentTheme = 'dark';
      for (const sec of themedSections) {
        const rect = sec.getBoundingClientRect();
        if (rect.top <= probeY && rect.bottom > probeY) {
          currentTheme = sec.dataset.headerTheme || 'light';
          break;
        }
      }
      header.dataset.theme = currentTheme;

      if (!navLinks.length) return;
      const spyTargets = ['inicio', 'save-the-date', 'cerimonia', 'dicas', 'album', 'presenca', 'historia'];
      let activeKey = 'inicio';
      const spyLine = window.innerHeight * 0.34;

      for (const id of spyTargets) {
        const el = document.getElementById(id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= spyLine && rect.bottom > spyLine) {
          if (id === 'save-the-date' || id === 'inicio') activeKey = 'inicio';
          else if (id === 'cerimonia') activeKey = 'cerimonia';
          else if (id === 'presenca' || id === 'historia') activeKey = 'historia';
          else activeKey = id;
          break;
        }
      }
      setActiveNav(activeKey);
    }

    let ticking = false;
    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        updateHeaderAndSpy();
        ticking = false;
      });
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    updateHeaderAndSpy();
  }

  if (!menuToggle || !mobileMenu || !menuClose) return;

  function openMenu() {
    mobileMenu.hidden = false;
    requestAnimationFrame(() => mobileMenu.classList.add('is-open'));
    menuToggle.setAttribute('aria-expanded', 'true');
    document.body.classList.add('menu-open');
    menuClose.focus({ preventScroll: true });
  }

  function closeMenu(returnFocus = true) {
    mobileMenu.classList.remove('is-open');
    menuToggle.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('menu-open');
    window.setTimeout(() => {
      if (!mobileMenu.classList.contains('is-open')) mobileMenu.hidden = true;
    }, reducedMotion.matches ? 0 : 320);
    if (returnFocus) menuToggle.focus({ preventScroll: true });
  }

  menuToggle.addEventListener('click', openMenu);
  menuClose.addEventListener('click', () => closeMenu(true));
  mobileMenu.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => closeMenu(false));
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !mobileMenu.hidden) closeMenu(true);
  });
}

/* ==========================================================================
   Indicadores do Carrossel Split no Mobile (referencia_07)
   ========================================================================== */
function setUpSplitCarousel() {
  const track = document.getElementById('splitTrack');
  const dots = Array.from(document.querySelectorAll('.split-dot'));
  if (!track || !dots.length) return;

  const panels = Array.from(track.querySelectorAll('.split-panel'));

  function setDot(activeIdx) {
    dots.forEach((dot, idx) => dot.classList.toggle('is-active', idx === activeIdx));
  }

  dots.forEach((dot, idx) => {
    dot.addEventListener('click', () => {
      panels[idx]?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      setDot(idx);
    });
  });

  let scrollTimer;
  track.addEventListener('scroll', () => {
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => {
      const center = track.scrollLeft + track.clientWidth / 2;
      let closest = 0;
      let minDist = Infinity;
      panels.forEach((panel, idx) => {
        const panelCenter = panel.offsetLeft + panel.offsetWidth / 2;
        const dist = Math.abs(panelCenter - center);
        if (dist < minDist) {
          minDist = dist;
          closest = idx;
        }
      });
      setDot(closest);
    }, 60);
  }, { passive: true });
}

/* ==========================================================================
   Lightbox do Álbum de Fotos
   ========================================================================== */
function setUpLightbox() {
  const dialog = document.getElementById('lightboxDialog');
  const img = document.getElementById('lightboxImg');
  const counter = document.getElementById('lightboxCounter');
  const caption = document.getElementById('lightboxCaption');
  const closeBtn = document.getElementById('lightboxClose');
  const prevBtn = document.getElementById('lightboxPrev');
  const nextBtn = document.getElementById('lightboxNext');
  const triggers = Array.from(document.querySelectorAll('[data-lightbox]'));
  if (!dialog || !img || !triggers.length || typeof dialog.showModal !== 'function') return;

  const photos = triggers.map((btn) => {
    const thumb = btn.querySelector('img');
    return {
      src: thumb?.getAttribute('src') || '',
      alt: thumb?.getAttribute('alt') || '',
    };
  });

  let current = 0;

  function show(index) {
    current = (index + photos.length) % photos.length;
    img.src = photos[current].src;
    img.alt = photos[current].alt;
    if (counter) counter.textContent = `${current + 1} / ${photos.length}`;
    if (caption) caption.textContent = photos[current].alt;
  }

  triggers.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      show(idx);
      if (!dialog.open) dialog.showModal();
    });
  });

  closeBtn?.addEventListener('click', () => dialog.close());
  prevBtn?.addEventListener('click', () => show(current - 1));
  nextBtn?.addEventListener('click', () => show(current + 1));

  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft') show(current - 1);
    else if (event.key === 'ArrowRight') show(current + 1);
  });

  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

/* ==========================================================================
   RSVP Minimalista (confirmar.html)
   ========================================================================== */
function setUpRsvp() {
  const form = document.getElementById('rsvpForm');
  const nomeInput = document.getElementById('rsvpNome');
  const error = document.getElementById('rsvpErr');
  const submit = document.getElementById('rsvpSubmit');
  const success = document.getElementById('rsvpSuccess');
  const guestName = document.getElementById('rsvpGuestName');
  const waLink = document.getElementById('rsvpWaLink');
  const resetBtn = document.getElementById('rsvpReset');
  if (!form || !nomeInput || !error || !submit || !success) return;

  function expandIfTyped() {
    if (nomeInput.value.trim().length > 0) form.classList.add('is-expanded');
  }

  nomeInput.addEventListener('input', expandIfTyped);
  nomeInput.addEventListener('focus', () => form.classList.add('is-expanded'));

  form.querySelectorAll('.stepper-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const field = form.elements[btn.dataset.step];
      if (!field) return;
      const delta = Number(btn.dataset.delta || 0);
      const next = Math.max(0, Math.min(20, (Number(field.value) || 0) + delta));
      field.value = String(next);
      error.textContent = '';
    });
  });

  form.addEventListener('input', () => {
    error.textContent = '';
  });

  if (form.dataset.firebaseManaged === 'true') {
    return;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    form.classList.add('is-expanded');

    const data = new FormData(form);
    const nome = String(data.get('nome') || '').trim();
    const email = String(data.get('email') || '').trim();
    const tel = String(data.get('tel') || '').trim();
    const adultos = Number(data.get('adultos'));
    const criancas = Number(data.get('criancas'));
    const telDigits = tel.replace(/\D/g, '');

    if (!nome || !/^\S+@\S+\.\S+$/.test(email) || !/^\+?[\d\s().-]+$/.test(tel)
      || telDigits.length < 10 || telDigits.length > 15) {
      error.textContent = 'Confira seu nome completo, e-mail e celular com DDD.';
      return;
    }

    if (adultos + criancas < 1) {
      error.textContent = 'Informe ao menos uma pessoa.';
      return;
    }

    const recipient = (form.dataset.wa || '').trim();
    if (!/^[1-9]\d{9,14}$/.test(recipient)) {
      error.textContent = 'A confirmação pelo WhatsApp ainda está indisponível.';
      return;
    }

    error.textContent = '';
    const message = [
      'Olá! Confirmo presença no casamento de Matheus & Daiara.',
      'Data: 04/09/2027 · Chegada sugerida: 16h30 · Cerimônia: 17h (Conexão Hall)',
      `Nome: ${nome}`,
      `E-mail: ${email}`,
      `Celular: ${tel}`,
      `Adultos: ${adultos}`,
      `Crianças: ${criancas}`,
    ].join('\n');

    const waUrl = `https://wa.me/${recipient}?text=${encodeURIComponent(message)}`;
    if (guestName) guestName.textContent = nome;
    if (waLink) waLink.href = waUrl;

    form.hidden = true;
    success.hidden = false;
    success.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  resetBtn?.addEventListener('click', () => {
    success.hidden = true;
    form.hidden = false;
    form.classList.add('is-expanded');
    nomeInput.focus({ preventScroll: true });
  });

  submit.disabled = false;
}

/* ==========================================================================
   Scroll Reveal Progressivo (blur, curtain, line e fade-up)
   ========================================================================== */
function setUpScrollReveals() {
  const targets = Array.from(document.querySelectorAll('[data-reveal]'));
  if (!targets.length) return;

  if (reducedMotion.matches || !('IntersectionObserver' in window)) {
    targets.forEach((el) => el.classList.add('is-visible'));
    return;
  }

  const root = document.documentElement;
  root.classList.add('js-reveal');

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    });
  }, {
    threshold: 0.08,
    rootMargin: '0px 0px -28px 0px',
  });

  function revealInView() {
    const vh = window.innerHeight || root.clientHeight;
    targets.forEach((el) => {
      if (el.classList.contains('is-visible')) return;
      if (el.getBoundingClientRect().top < vh + 40) {
        el.classList.add('is-visible');
        observer.unobserve(el);
      }
    });
  }

  targets.forEach((el) => observer.observe(el));
  window.addEventListener('hashchange', () => window.setTimeout(revealInView, 140));
  requestAnimationFrame(revealInView);
}

/* ==========================================================================
   Parallax Sutil nas Cápsulas (desktop, ponteiro fino)
   ========================================================================== */
function setUpParallax() {
  const items = Array.from(document.querySelectorAll('[data-parallax]'));
  if (!items.length || reducedMotion.matches || !finePointer.matches) return;

  let ticking = false;
  function update() {
    ticking = false;
    const vh = window.innerHeight;
    items.forEach((el) => {
      const speed = Number(el.dataset.parallax || 0);
      if (!speed || !el.classList.contains('is-visible')) return;
      const rect = el.getBoundingClientRect();
      const offset = (rect.top + rect.height / 2 - vh / 2) * speed;
      const clamped = Math.max(-18, Math.min(18, offset));
      el.style.transform = `translate3d(0, calc(var(--base-y, 0px) + ${clamped.toFixed(1)}px), 0)`;
    });
  }

  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(update);
  }, { passive: true });
}

/* ==========================================================================
   Botões Magnéticos Sutis (desktop)
   ========================================================================== */
function setUpMagneticButtons() {
  if (reducedMotion.matches || !finePointer.matches) return;
  document.querySelectorAll('.pill-cta').forEach((btn) => {
    btn.addEventListener('mousemove', (event) => {
      const rect = btn.getBoundingClientRect();
      const dx = (event.clientX - (rect.left + rect.width / 2)) * 0.08;
      const dy = (event.clientY - (rect.top + rect.height / 2)) * 0.14;
      const x = Math.max(-5, Math.min(5, dx));
      const y = Math.max(-3, Math.min(3, dy));
      btn.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.transform = '';
    });
  });
}

/* ==========================================================================
   Transição Suave entre index.html e confirmar.html
   ========================================================================== */
function setUpPageTransitions() {
  window.addEventListener('pageshow', () => {
    document.body.classList.remove('page-leaving');
  });

  if (reducedMotion.matches) return;

  document.querySelectorAll('a[data-page-link]').forEach((link) => {
    link.addEventListener('click', (event) => {
      if (event.defaultPrevented || event.button !== 0
        || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const href = link.getAttribute('href');
      if (!href || href.startsWith('#') || link.target === '_blank') return;

      const targetUrl = new URL(href, window.location.href);
      if (targetUrl.origin !== window.location.origin) return;
      if (targetUrl.pathname === window.location.pathname && targetUrl.hash) return;

      event.preventDefault();
      document.body.classList.add('page-leaving');
      window.setTimeout(() => {
        window.location.href = targetUrl.href;
      }, 220);
    });
  });
}

/* Inicialização */
setUpMusic();
setUpScrollProgress();
setUpHeroSlideshow();
setUpCountdown();
setUpNavigation();
setUpSplitCarousel();
setUpLightbox();
setUpRsvp();
setUpScrollReveals();
setUpParallax();
setUpMagneticButtons();
setUpPageTransitions();
