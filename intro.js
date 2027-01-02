/* Abertura em vídeo: toque → vídeo → dissolve para o site com a música */
(function () {
  'use strict';

  const ZOOM_AT = 5.6;        // s: o cartão começa a tomar a tela
  const LEAVE_BEFORE = 1.2;   // s antes do fim: inicia o dissolve (vídeo ainda em movimento)
  const LEAVE_MS = 1500;

  const root = document.documentElement;
  const intro = document.getElementById('invitationIntro');
  const release = () => window.dispatchEvent(new CustomEvent('intro:released'));

  if (!intro || !root.classList.contains('has-intro')) {
    if (intro) intro.hidden = true;
    root.classList.remove('has-intro', 'intro-active', 'intro-hold-hero');
    release();
    return;
  }

  const video = document.getElementById('introVideo');
  const frame = intro.querySelector('.intro__frame');
  const startBtn = document.getElementById('introTrigger');
  const skipBtn = document.getElementById('introSkip');
  const music = document.getElementById('weddingMusic');

  let started = false;
  let leaving = false;
  let stallTimer = null;

  function setInert(value) {
    ['#siteHeader', '#conteudo', '.site-footer', '#musicToggle'].forEach((s) => {
      const el = document.querySelector(s);
      if (el) el.inert = value;
    });
  }

  /* Precisa rodar dentro do toque: libera o áudio (mudo) para soar depois */
  function primeMusic() {
    if (!music) return;
    music.muted = true;
    music.play()?.catch(() => {});
  }

  function startMusic() {
    if (!music) return;
    video.muted = true;
    music.currentTime = 0;
    music.volume = 0;          // iOS ignora volume; nos demais faz o fade-in
    music.muted = false;
    music.play()?.catch(() => {});
    const t0 = performance.now();
    (function fade(now) {
      const p = Math.min(1, Math.max(0, (now - t0) / 1800));
      music.volume = p;
      if (p < 1) requestAnimationFrame(fade);
    })(t0);
  }

  function leave() {
    if (leaving) return;
    leaving = true;
    clearTimeout(stallTimer);
    startMusic();
    root.classList.remove('intro-hold-hero');
    intro.classList.add('is-leaving');
    window.setTimeout(() => {
      video.pause();
      intro.hidden = true;
      setInert(false);
      root.classList.remove('intro-active');
      release();
      document.getElementById('titulo')?.focus({ preventScroll: true });
    }, LEAVE_MS);
  }

  /* Se o vídeo travar (rede ruim), segue para o site */
  function armStallGuard() {
    clearTimeout(stallTimer);
    stallTimer = window.setTimeout(leave, 6000);
  }

  function onTime() {
    if (leaving) return;
    armStallGuard();
    const t = video.currentTime;
    const left = (video.duration || 10) - t;
    if (t >= ZOOM_AT && !intro.classList.contains('is-zooming')) {
      const portrait = window.innerHeight >= window.innerWidth;
      const cover = portrait
        ? Math.max(1, (window.innerHeight / frame.offsetHeight) * 1.07)
        : 1;
      intro.style.setProperty('--cover', cover.toFixed(3));
      intro.classList.add('is-zooming');
    }
    // fade-out do som do próprio vídeo antes da música
    if (left < LEAVE_BEFORE + 1) {
      video.volume = Math.max(0, Math.min(1, left - LEAVE_BEFORE));
    }
    if (left <= LEAVE_BEFORE) leave();
  }

  function start() {
    if (started) return;
    started = true;
    intro.classList.add('is-playing');
    primeMusic();
    armStallGuard();

    // timeupdate é pouco frequente; acompanha quadro a quadro
    (function watch() {
      if (leaving) return;
      if (!video.paused && video.currentTime > 0) onTime();
      requestAnimationFrame(watch);
    })();

    video.play().catch(() => {
      video.muted = true;
      video.play().catch(leave);
    });
  }

  setInert(true);
  startBtn.addEventListener('click', start);
  skipBtn.addEventListener('click', () => {
    if (!started) primeMusic();
    started = true;
    leave();
  });
  video.addEventListener('ended', leave);
  video.addEventListener('error', () => { if (started) leave(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !intro.hidden) skipBtn.click();
  });
  // o rAF acima é quem marca o progresso; se a aba ficar oculta, não pular sozinho
  document.addEventListener('visibilitychange', () => {
    if (!started || leaving) return;
    if (document.hidden) { clearTimeout(stallTimer); video.pause(); }
    else { armStallGuard(); video.play().catch(leave); }
  });
})();
