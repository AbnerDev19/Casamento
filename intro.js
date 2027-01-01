/* ==========================================================================
   Controlador Cinematográfico — Abertura 3D do Convite Azul Serenity
   --------------------------------------------------------------------------
   Máquina de estados determinística (Web Animations API / Promises):
     1. closed
     2. opening
     3. card-emerging
     4. flipping
     5. revealing
     6. entering-website
     7. completed
   ========================================================================== */
(function () {
  'use strict';

  const FRONT_SRC = 'images/convite-frente.png';
  const GAZEBO_SRC = 'images/convite-gazebo.jpg';
  const IMG_RATIO = 9 / 16;

  const STATE_LABELS = {
    closed: 'Convite fechado. Toque para abrir.',
    opening: 'Abrindo o envelope do convite.',
    'card-emerging': 'Retirando o cartão com o monograma.',
    flipping: 'Virando o cartão para revelar o interior ilustrado.',
    revealing: 'Entrando na ilustração do gazebo.',
    'entering-website': 'Revelando o site do casamento.',
    completed: 'Convite aberto.',
  };

  const rootHtml = document.documentElement;
  const introEl = document.getElementById('invitationIntro');
  if (!introEl) {
    rootHtml.classList.remove('has-intro', 'intro-active', 'intro-hold-hero');
    window.dispatchEvent(new CustomEvent('intro:released'));
    return;
  }

  const sceneEl = introEl.querySelector('.intro-scene');
  const envelopeEl = introEl.querySelector('.envelope');
  const shellBackEl = introEl.querySelector('.envelope-shell-back');
  const pocketEl = introEl.querySelector('.envelope-pocket');
  const flapEl = introEl.querySelector('.envelope-flap');
  const sealEl = introEl.querySelector('.envelope-seal');
  const cardEl = introEl.querySelector('.invitation-card');
  const triggerEl = document.getElementById('introTrigger');
  const cueEl = document.getElementById('introCue');
  const skipEl = document.getElementById('introSkip');
  const liveEl = document.getElementById('introLive');
  const gazeboRevealEl = document.getElementById('gazeboReveal');
  const gazeboAmbientEl = gazeboRevealEl?.querySelector('.gazebo-reveal__ambient');
  const gazeboArtEl = gazeboRevealEl?.querySelector('.gazebo-reveal__art');

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const activeAnimations = new Set();

  let state = 'closed';
  let running = false;
  let aborted = false;
  let skipping = false;
  let skipSeq = 0;
  let startedByKeyboard = false;
  let watchdogTimer = null;
  let preloadPromise = null;

  function setBackgroundInert(isInert) {
    ['#siteHeader', '#conteudo', '.site-footer', '#musicToggle'].forEach((selector) => {
      const el = document.querySelector(selector);
      if (el) el.inert = isInert;
    });
  }

  function setState(nextState) {
    state = nextState;
    introEl.dataset.introState = nextState;
    if (liveEl && STATE_LABELS[nextState]) {
      liveEl.textContent = STATE_LABELS[nextState];
    }
  }

  function clearWatchdog() {
    if (watchdogTimer !== null) {
      window.clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }
  }

  function pauseAllAnimations() {
    activeAnimations.forEach((anim) => {
      try {
        if (anim.playState === 'running') {
          anim.pause();
        }
      } catch {
        /* ignore */
      }
    });
  }

  function cancelAllAnimations() {
    activeAnimations.forEach((anim) => {
      try {
        anim.cancel();
      } catch {
        /* ignore */
      }
    });
    activeAnimations.clear();

    const animatedTargets = [
      introEl,
      sceneEl,
      envelopeEl,
      shellBackEl,
      pocketEl,
      flapEl,
      sealEl,
      cardEl,
      cueEl,
      skipEl,
      liveEl,
      gazeboRevealEl,
      gazeboAmbientEl,
      gazeboArtEl,
      ...(cardEl ? Array.from(cardEl.children) : []),
    ];
    animatedTargets.forEach((el) => {
      if (!el || typeof el.getAnimations !== 'function') return;
      el.getAnimations().forEach((anim) => {
        if (typeof CSSAnimation === 'function' && anim instanceof CSSAnimation) return;
        if (typeof CSSTransition === 'function' && anim instanceof CSSTransition) return;
        try {
          anim.cancel();
        } catch {
          /* ignore */
        }
      });
    });
  }

  function animateEl(el, keyframes, options) {
    if (!el || typeof el.animate !== 'function') {
      return Promise.resolve();
    }
    const opts = { fill: 'forwards', ...options };
    const anim = el.animate(keyframes, opts);
    activeAnimations.add(anim);
    return anim.finished
      .catch(() => {})
      .finally(() => {
        if (opts.fill === 'none') {
          activeAnimations.delete(anim);
        }
      });
  }

  function waitViaAnimation(durationMs) {
    return animateEl(
      liveEl || introEl,
      [{ opacity: 1 }, { opacity: 1 }],
      { duration: Math.max(0, durationMs), fill: 'none' }
    );
  }

  function preloadImages() {
    if (preloadPromise) return preloadPromise;

    const loadOne = (src) => new Promise((resolve) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (typeof img.decode === 'function') {
          img.decode().catch(() => {}).finally(resolve);
        } else {
          resolve();
        }
      };
      img.onerror = resolve;
      img.src = src;
    });

    const timeout = new Promise((resolve) => {
      window.setTimeout(resolve, 900);
    });

    preloadPromise = Promise.race([
      Promise.all([loadOne(FRONT_SRC), loadOne(GAZEBO_SRC)]),
      timeout,
    ]);
    return preloadPromise;
  }

  function resetInlineStyles() {
    const targets = [
      introEl,
      sceneEl,
      envelopeEl,
      shellBackEl,
      pocketEl,
      flapEl,
      sealEl,
      cardEl,
      cueEl,
      gazeboRevealEl,
      gazeboAmbientEl,
      gazeboArtEl,
    ];
    targets.forEach((el) => {
      if (!el) return;
      el.style.transform = '';
      el.style.opacity = '';
      el.style.visibility = '';
      el.style.width = '';
      el.style.height = '';
      el.style.marginLeft = '';
      el.style.marginTop = '';
      el.style.borderRadius = '';
    });
    if (gazeboRevealEl) {
      gazeboRevealEl.classList.remove('is-active', 'is-tall-viewport', 'is-wide-viewport');
    }
    if (skipEl) skipEl.style.opacity = '';
  }

  function releaseWebsite(moveFocusToHeading) {
    clearWatchdog();
    cancelAllAnimations();
    setBackgroundInert(false);
    rootHtml.classList.remove('intro-hold-hero', 'intro-active');
    introEl.hidden = true;
    introEl.setAttribute('aria-hidden', 'true');
    setState('completed');
    running = false;
    skipping = false;
    window.dispatchEvent(new CustomEvent('intro:released'));

    if (moveFocusToHeading) {
      const heading = document.getElementById('titulo');
      heading?.focus({ preventScroll: true });
    }
  }

  function computeCardFocusScale() {
    if (!cardEl) return 1.24;
    const vw = window.innerWidth || document.documentElement.clientWidth || 390;
    const vh = window.innerHeight || document.documentElement.clientHeight || 844;
    const w = cardEl.offsetWidth || 226;
    const h = cardEl.offsetHeight || (w / IMG_RATIO);
    const maxScaleW = (vw * 0.82) / w;
    const maxScaleH = (vh * 0.72) / h;
    return Math.max(1.0, Math.min(1.24, maxScaleW, maxScaleH));
  }

  function prepareGazeboFrame() {
    if (!gazeboRevealEl || !gazeboArtEl || !cardEl) return null;

    const vw = window.innerWidth || document.documentElement.clientWidth || 390;
    const vh = window.innerHeight || document.documentElement.clientHeight || 844;
    const cardRect = cardEl.getBoundingClientRect();

    let targetW;
    let targetH;
    gazeboRevealEl.classList.remove('is-tall-viewport', 'is-wide-viewport');

    if (vw / vh <= IMG_RATIO) {
      targetW = vw;
      targetH = vw / IMG_RATIO;
      if (vh - targetH > 6) {
        gazeboRevealEl.classList.add('is-tall-viewport');
      }
    } else {
      targetH = vh;
      targetW = vh * IMG_RATIO;
      if (vw - targetW > 6) {
        gazeboRevealEl.classList.add('is-wide-viewport');
      }
    }

    gazeboArtEl.style.width = `${targetW.toFixed(2)}px`;
    gazeboArtEl.style.height = `${targetH.toFixed(2)}px`;
    gazeboArtEl.style.marginLeft = `${(-targetW / 2).toFixed(2)}px`;
    gazeboArtEl.style.marginTop = `${(-targetH / 2).toFixed(2)}px`;

    const cardCenterX = cardRect.left + cardRect.width / 2;
    const cardCenterY = cardRect.top + cardRect.height / 2;
    const dx = cardCenterX - vw / 2;
    const dy = cardCenterY - vh / 2;
    const startScale = targetW > 0 ? cardRect.width / targetW : 0.6;

    return {
      dx: Number.isFinite(dx) ? dx : 0,
      dy: Number.isFinite(dy) ? dy : 0,
      startScale: Number.isFinite(startScale) && startScale > 0.1 ? startScale : 0.6,
    };
  }

  async function runReducedMotionSequence() {
    const ease = 'cubic-bezier(0.22, 1, 0.36, 1)';

    setState('opening');
    await Promise.all([
      animateEl(cueEl, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: ease }),
      animateEl(envelopeEl, [{ opacity: 1 }, { opacity: 0.9 }], { duration: 260, easing: ease }),
    ]);
    if (aborted) return;

    setState('card-emerging');
    if (shellBackEl) shellBackEl.style.opacity = '0';
    if (pocketEl) pocketEl.style.opacity = '0';
    if (flapEl) flapEl.style.opacity = '0';
    if (cardEl) {
      cardEl.style.transform = 'translate3d(0, -6%, 0) scale(1.12)';
      cardEl.style.opacity = '0';
    }
    await animateEl(cardEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 360, easing: ease });
    if (aborted) return;
    await waitViaAnimation(260);
    if (aborted) return;

    setState('flipping');
    const frame = prepareGazeboFrame();
    if (gazeboRevealEl && gazeboArtEl && frame) {
      gazeboRevealEl.classList.add('is-active');
      if (gazeboAmbientEl) gazeboAmbientEl.style.opacity = '1';
      gazeboArtEl.style.transform = 'translate3d(0, 0, 0) scale(1)';
      gazeboArtEl.style.borderRadius = '0px';
      await Promise.all([
        animateEl(cardEl, [{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: ease }),
        animateEl(gazeboRevealEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 380, easing: ease }),
      ]);
    }
    if (aborted) return;

    setState('revealing');
    await waitViaAnimation(380);
    if (aborted) return;

    setState('entering-website');
    rootHtml.classList.remove('intro-hold-hero');
    await animateEl(introEl, [{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: ease });
    if (aborted) return;

    releaseWebsite(startedByKeyboard);
  }

  async function runSequence() {
    if (running || state !== 'closed') return;
    running = true;
    aborted = false;

    clearWatchdog();
    watchdogTimer = window.setTimeout(() => {
      if (state !== 'completed') releaseWebsite(startedByKeyboard);
    }, 12000);

    try {
      await preloadImages();
      if (aborted) return;

      if (reducedMotionQuery.matches) {
        await runReducedMotionSequence();
        return;
      }

      const easeCinema = 'cubic-bezier(0.22, 1, 0.36, 1)';
      const easeFlap = 'cubic-bezier(0.32, 0.04, 0.22, 1)';
      const easeFlip = 'cubic-bezier(0.45, 0.05, 0.25, 1)';
      const easeZoom = 'cubic-bezier(0.25, 0.1, 0.25, 1)';

      /* ---- 2. opening: aba abre suavemente em 3D no eixo X ---- */
      setState('opening');
      // Trava o frame inicial sem o breathe para zero salto
      if (envelopeEl) envelopeEl.style.transform = 'scale(1) translate3d(0, 0, 0)';

      await Promise.all([
        animateEl(
          cueEl,
          [
            { opacity: 1, transform: 'translateX(-50%) translateY(0)' },
            { opacity: 0, transform: 'translateX(-50%) translateY(8px)' },
          ],
          { duration: 320, easing: easeCinema }
        ),
        animateEl(
          sceneEl,
          [
            { transform: 'translate3d(0, 0, 0)' },
            { transform: 'translate3d(0, 8%, 0)' },
          ],
          { duration: 850, easing: easeCinema }
        ),
        animateEl(
          sealEl,
          [
            { opacity: 1, transform: 'translateX(-50%) translateZ(1.2px) scale(1)' },
            { opacity: 0, transform: 'translateX(-50%) translateZ(1.2px) scale(0.9)' },
          ],
          { duration: 280, easing: easeCinema }
        ),
        animateEl(
          flapEl,
          [
            { transform: 'translateZ(12px) rotateX(0deg)', offset: 0 },
            { transform: 'translateZ(12px) rotateX(88deg)', offset: 0.48 },
            { transform: 'translateZ(-2px) rotateX(178deg)', offset: 1 },
          ],
          { duration: 980, easing: easeFlap }
        ),
      ]);
      if (aborted) return;

      /* ---- 3. card-emerging: cartão desliza limpo do bolso ---- */
      setState('card-emerging');

      const envH = envelopeEl?.offsetHeight || 260;
      const dropA = Math.round(envH * 0.48);
      const dropB = Math.round(envH * 0.86);

      // 3A: separação relativa total = 102% para a base liberar a boca do bolso
      await Promise.all([
        animateEl(
          cardEl,
          [
            { transform: 'translate3d(0, 0, 4px)' },
            { transform: 'translate3d(0, -54%, 8px)' },
          ],
          { duration: 920, easing: easeCinema }
        ),
        animateEl(
          shellBackEl,
          [
            { transform: 'translate3d(0, 0, 0)' },
            { transform: `translate3d(0, ${dropA}px, 0)` },
          ],
          { duration: 920, easing: easeCinema }
        ),
        animateEl(
          pocketEl,
          [
            { transform: 'translate3d(0, 0, 10px)' },
            { transform: `translate3d(0, ${dropA}px, 10px)` },
          ],
          { duration: 920, easing: easeCinema }
        ),
        animateEl(
          flapEl,
          [
            { transform: 'translateY(0px) translateZ(-2px) rotateX(178deg)' },
            { transform: `translateY(${dropA}px) translateZ(-2px) rotateX(178deg)` },
          ],
          { duration: 920, easing: easeCinema }
        ),
      ]);
      if (aborted) return;

      // 3B: avança em Z com segurança e centraliza o cartão enquanto o envelope sai
      const cardScale = computeCardFocusScale();
      const cardFocusEnd = `translate3d(0, -8%, 64px) scale(${cardScale.toFixed(3)})`;

      await Promise.all([
        animateEl(
          cardEl,
          [
            { transform: 'translate3d(0, -54%, 8px)' },
            { transform: cardFocusEnd },
          ],
          { duration: 820, easing: easeCinema }
        ),
        animateEl(
          shellBackEl,
          [
            { transform: `translate3d(0, ${dropA}px, 0)`, opacity: 1 },
            { transform: `translate3d(0, ${dropB}px, 0)`, opacity: 0 },
          ],
          { duration: 760, easing: easeCinema }
        ),
        animateEl(
          pocketEl,
          [
            { transform: `translate3d(0, ${dropA}px, 10px)`, opacity: 1 },
            { transform: `translate3d(0, ${dropB}px, 10px)`, opacity: 0 },
          ],
          { duration: 760, easing: easeCinema }
        ),
        animateEl(
          flapEl,
          [
            { transform: `translateY(${dropA}px) translateZ(-2px) rotateX(178deg)`, opacity: 1 },
            { transform: `translateY(${dropB}px) translateZ(-2px) rotateX(178deg)`, opacity: 0 },
          ],
          { duration: 760, easing: easeCinema }
        ),
      ]);
      if (aborted) return;

      // 3C: pausa cinematográfica de contemplação da frente com o monograma original
      const cardScaleHold = cardScale + 0.02;
      await animateEl(
        cardEl,
        [
          { transform: `translate3d(0, -8%, 64px) scale(${cardScale.toFixed(3)})` },
          { transform: `translate3d(0, -8%, 64px) scale(${cardScaleHold.toFixed(3)})` },
        ],
        { duration: 520, easing: easeZoom }
      );
      if (aborted) return;

      /* ---- 4. flipping: vira o mesmo cartão físico para revelar o gazebo ---- */
      setState('flipping');
      const flipMidScale = cardScaleHold * 1.03;

      await animateEl(
        cardEl,
        [
          {
            transform: `translate3d(0, -8%, 64px) scale(${cardScaleHold.toFixed(3)}) rotateY(0deg)`,
            offset: 0,
          },
          {
            transform: `translate3d(0, -9%, 108px) scale(${flipMidScale.toFixed(3)}) rotateY(88deg)`,
            offset: 0.46,
          },
          {
            transform: `translate3d(0, -8%, 64px) scale(${cardScale.toFixed(3)}) rotateY(180deg)`,
            offset: 1,
          },
        ],
        { duration: 1100, easing: easeFlip }
      );
      if (aborted) return;

      // Contemplação breve da aquarela do gazebo no verso do cartão
      const gazeboHoldScale = cardScale + 0.02;
      await animateEl(
        cardEl,
        [
          { transform: `translate3d(0, -8%, 64px) scale(${cardScale.toFixed(3)}) rotateY(180deg)` },
          { transform: `translate3d(0, -8%, 64px) scale(${gazeboHoldScale.toFixed(3)}) rotateY(180deg)` },
        ],
        { duration: 420, easing: easeZoom }
      );
      if (aborted) return;

      /* ---- 5. revealing: FLIP sem salto e zoom cinematográfico no gazebo ---- */
      setState('revealing');
      const frame = prepareGazeboFrame();
      if (!frame || !gazeboRevealEl || !gazeboArtEl) {
        releaseWebsite(startedByKeyboard);
        return;
      }

      // Troca atômica no mesmo frame: cartão físico dá lugar ao plano de zoom intacto
      gazeboArtEl.style.transform =
        `translate3d(${frame.dx.toFixed(2)}px, ${frame.dy.toFixed(2)}px, 0) scale(${frame.startScale.toFixed(4)})`;
      gazeboArtEl.style.borderRadius = '4px';
      gazeboRevealEl.classList.add('is-active');
      if (cardEl) cardEl.style.visibility = 'hidden';

      await Promise.all([
        animateEl(
          gazeboAmbientEl,
          [{ opacity: 0 }, { opacity: 1 }],
          { duration: 1100, easing: easeZoom }
        ),
        animateEl(
          gazeboArtEl,
          [
            {
              transform: `translate3d(${frame.dx.toFixed(2)}px, ${frame.dy.toFixed(2)}px, 0) scale(${frame.startScale.toFixed(4)})`,
              borderRadius: '4px',
            },
            {
              transform: 'translate3d(0, 0, 0) scale(1.03)',
              borderRadius: '0px',
            },
          ],
          { duration: 1650, easing: easeZoom }
        ),
      ]);
      if (aborted) return;

      /* ---- 6. entering-website: dissolve para o site real ---- */
      setState('entering-website');

      const heroReleaseTask = waitViaAnimation(180).then(() => {
        if (!aborted) rootHtml.classList.remove('intro-hold-hero');
      });

      await Promise.all([
        heroReleaseTask,
        animateEl(
          gazeboArtEl,
          [
            { transform: 'translate3d(0, 0, 0) scale(1.03)' },
            { transform: 'translate3d(0, 0, 0) scale(1.09)' },
          ],
          { duration: 1050, easing: easeCinema }
        ),
        animateEl(
          introEl,
          [{ opacity: 1 }, { opacity: 0 }],
          { duration: 1050, easing: easeCinema }
        ),
      ]);
      if (aborted) return;

      /* ---- 7. completed: remove camada e libera navegação normal ---- */
      releaseWebsite(startedByKeyboard);
    } catch {
      releaseWebsite(startedByKeyboard);
    }
  }

  function skip() {
    if (state === 'completed' || skipping) return;
    skipping = true;
    const token = ++skipSeq;
    aborted = true;
    clearWatchdog();
    const rawOpacity = parseFloat(window.getComputedStyle(introEl).opacity);
    const currentOpacity = Number.isFinite(rawOpacity) ? rawOpacity : 1;
    pauseAllAnimations();
    rootHtml.classList.remove('intro-hold-hero');

    if (reducedMotionQuery.matches || currentOpacity < 0.05) {
      releaseWebsite(true);
      return;
    }

    setState('entering-website');
    animateEl(introEl, [{ opacity: currentOpacity }, { opacity: 0 }], {
      duration: 320,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    }).finally(() => {
      if (skipping && token === skipSeq) {
        releaseWebsite(true);
      }
    });
  }

  function replay() {
    aborted = true;
    skipping = false;
    skipSeq += 1;
    clearWatchdog();
    cancelAllAnimations();
    running = false;
    startedByKeyboard = false;
    resetInlineStyles();
    rootHtml.classList.add('has-intro', 'intro-active', 'intro-hold-hero');
    introEl.hidden = false;
    introEl.removeAttribute('aria-hidden');
    setBackgroundInert(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
    setState('closed');
    triggerEl?.focus({ preventScroll: true });
  }

  function handleStart(event) {
    if (state !== 'closed' || running) return;
    startedByKeyboard = Boolean(event && event.detail === 0);
    runSequence();
  }

  // Se o script inline do <head> optou por pular a abertura (ex.: retorno de confirmar.html ou #hash)
  if (!rootHtml.classList.contains('has-intro')) {
    introEl.hidden = true;
    introEl.setAttribute('aria-hidden', 'true');
    setBackgroundInert(false);
    setState('completed');
    window.dispatchEvent(new CustomEvent('intro:released'));
  } else {
    setBackgroundInert(true);
    setState('closed');
    preloadImages();
  }

  triggerEl?.addEventListener('click', handleStart);
  cueEl?.addEventListener('click', handleStart);
  skipEl?.addEventListener('click', () => skip());

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !introEl.hidden && state !== 'completed') {
      event.preventDefault();
      skip();
    }
  });

  // API pública simples para depuração e verificação automatizada
  window.__invitationIntro = {
    getState: () => state,
    start: () => runSequence(),
    skip,
    replay,
  };
})();
