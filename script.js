/* ==========================================================================
   Configurações do Casamento (edite aqui quando definir a data/foto final)
   ========================================================================== */
// Ex.: '2026-12-12T16:30:00-03:00'. Vazio = exibe os marcos editoriais (16h30 · Brasília, DF).
const DATA_ISO_CASAMENTO = '';
// Opcional: caminho para substituir a foto principal do Hero (ex.: 'images/pre-wedding.jpg').
const FOTO_PRE_WEDDING = '';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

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
    // Reinicia sutilmente a animação Ken Burns no slide ativo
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
   Contagem Regressiva (ou marcos editoriais quando sem data definida)
   ========================================================================== */
function setUpCountdown() {
  const container = document.getElementById('countdown');
  const heroDate = document.getElementById('heroDate');
  if (!container || !DATA_ISO_CASAMENTO) return;

  const target = new Date(DATA_ISO_CASAMENTO);
  if (Number.isNaN(target.getTime())) return;

  if (heroDate) {
    const formatted = target.toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    });
    heroDate.textContent = `${formatted} · 16h30`;
  }

  function pad(n) {
    return String(Math.max(0, n)).padStart(2, '0');
  }

  function render() {
    const now = new Date();
    const diff = target.getTime() - now.getTime();
    if (diff <= 0) {
      container.innerHTML = '<div class="count-unit count-unit--wide"><span class="count-num count-num--text">É hoje!</span><span class="count-label">16h30 · Conexão Hall</span></div>';
      return;
    }

    const totalSeconds = Math.floor(diff / 1000);
    const months = Math.floor(totalSeconds / (30.4375 * 86400));
    const afterMonths = totalSeconds - Math.floor(months * 30.4375 * 86400);
    const days = Math.floor(afterMonths / 86400);
    const hours = Math.floor((afterMonths % 86400) / 3600);
    const minutes = Math.floor((afterMonths % 3600) / 60);
    const seconds = afterMonths % 60;

    container.innerHTML = [
      [pad(months), months === 1 ? 'Mês' : 'Meses'],
      [pad(days), days === 1 ? 'Dia' : 'Dias'],
      [pad(hours), hours === 1 ? 'Hora' : 'Horas'],
      [pad(minutes), minutes === 1 ? 'Minuto' : 'Minutos'],
      [pad(seconds), seconds === 1 ? 'Segundo' : 'Segundos'],
    ].map(([num, label]) => (
      `<div class="count-unit"><span class="count-num">${num}</span><span class="count-label">${label}</span></div>`
    )).join('');
  }

  render();
  window.setInterval(render, 1000);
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

  // Tema do header + scroll-spy de seção ativa
  function updateHeaderAndSpy() {
    if (!header) return;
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

    const spyTargets = ['inicio', 'save-the-date', 'cerimonia', 'dicas', 'album', 'presenca', 'historia'];
    let activeKey = 'inicio';
    const spyLine = window.innerHeight * 0.34;

    for (const id of spyTargets) {
      const el = document.getElementById(id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top <= spyLine && rect.bottom > spyLine) {
        if (id === 'save-the-date' || id === 'inicio') activeKey = 'inicio';
        else if (id === 'cerimonia' || id === 'dicas') activeKey = 'dicas';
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

  // Menu mobile drawer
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
   RSVP Editorial Minimalista com Confirmação Personalizada (referencia_09/10)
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
    if (nomeInput.value.trim().length > 0) {
      form.classList.add('is-expanded');
    }
  }

  nomeInput.addEventListener('input', expandIfTyped);
  nomeInput.addEventListener('focus', () => form.classList.add('is-expanded'));

  // Steppers minimalistas (- / +) para adultos e crianças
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
   Scroll Reveal Progressivo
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
    rootMargin: '0px 0px -30px 0px',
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

/* Inicialização */
setUpMusic();
setUpHeroSlideshow();
setUpCountdown();
setUpNavigation();
setUpSplitCarousel();
setUpLightbox();
setUpRsvp();
setUpScrollReveals();
