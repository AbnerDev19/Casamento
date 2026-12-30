/* ==========================================================================
   Counter — Vanilla JS port of React Bits <Counter />
   Spring-physics rolling odometer with velocity SVG motion blur & intro spin
   ========================================================================== */
(function () {
  const ROOT = 'counter';
  const SR = 'counter__sr';
  const ROW = 'counter__row';
  const AFFIX = 'counter__affix';
  const DIGIT = 'counter__digit';
  const SIZER = 'counter__sizer';
  const WINDOW = 'counter__window';
  const STRIP = 'counter__strip';
  const NUMERAL = 'counter__numeral';
  const SYMBOL = 'counter__symbol';
  const SYMBOL_TEXT = 'counter__symbol-text';
  const BLUR = 'counter__blur';
  const MEASURE = 'counter__measure';

  const TAU = Math.PI * 2;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const NUMERIC = new Set(['integer', 'group', 'decimal', 'fraction']);
  const DIRECTIONS = ['auto', 'up', 'down', 'shortest'];
  const MASK =
    'linear-gradient(to bottom, rgba(0, 0, 0, 0) 0, rgba(0, 0, 0, 0.0355) calc(var(--counter-fade, 0em) * 0.1667), rgba(0, 0, 0, 0.2099) calc(var(--counter-fade, 0em) * 0.3333), rgba(0, 0, 0, 0.5) calc(var(--counter-fade, 0em) * 0.5), rgba(0, 0, 0, 0.7901) calc(var(--counter-fade, 0em) * 0.6667), rgba(0, 0, 0, 0.9645) calc(var(--counter-fade, 0em) * 0.8333), #000 var(--counter-fade, 0em), #000 calc(100% - var(--counter-fade, 0em)), rgba(0, 0, 0, 0.9645) calc(100% - var(--counter-fade, 0em) * 0.8333), rgba(0, 0, 0, 0.7901) calc(100% - var(--counter-fade, 0em) * 0.6667), rgba(0, 0, 0, 0.5) calc(100% - var(--counter-fade, 0em) * 0.5), rgba(0, 0, 0, 0.2099) calc(100% - var(--counter-fade, 0em) * 0.3333), rgba(0, 0, 0, 0.0355) calc(100% - var(--counter-fade, 0em) * 0.1667), rgba(0, 0, 0, 0) 100%)';

  let instanceCounter = 0;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const mod = (value, base) => ((value % base) + base) % base;
  const wrap = (offset) => mod(offset + 5, 10) - 5;

  const prefersReduced = () =>
    typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

  const stepBetween = (from, to, direction) => {
    const up = mod(to - from, 10);
    if (direction === 'up') return up;
    if (direction === 'down') return up === 0 ? 0 : up - 10;
    return up > 5 ? up - 10 : up;
  };

  const createFormatter = (locale, options) => {
    try {
      return new Intl.NumberFormat(locale, options);
    } catch {
      return new Intl.NumberFormat('en-US');
    }
  };

  const digitsFor = (formatter) => {
    const { locale, numberingSystem } = formatter.resolvedOptions();
    const plain = createFormatter(locale, { numberingSystem, useGrouping: false });
    return Array.from({ length: 10 }, (_, digit) => plain.format(digit));
  };

  const slotsFor = (formatter, digits, value) => {
    const parts = formatter.formatToParts(value);
    let first = -1;
    let last = -1;
    let place = 0;
    parts.forEach((part, index) => {
      if (!NUMERIC.has(part.type)) return;
      if (first < 0) first = index;
      last = index;
      if (part.type === 'integer') place += [...part.value].length;
    });
    let fraction = 0;
    const counts = {};
    const slots = [];
    parts.forEach((part, index) => {
      if (part.type === 'integer' || part.type === 'fraction') {
        [...part.value].forEach((char) => {
          const digit = Math.max(0, digits.indexOf(char));
          if (part.type === 'integer') {
            place -= 1;
            slots.push({ key: `i${place}`, kind: 'digit', digit, text: '', rank: -2 * place });
          } else {
            slots.push({ key: `f${fraction}`, kind: 'digit', digit, text: '', rank: 1 + fraction });
            fraction += 1;
          }
        });
      } else if (part.type === 'group') {
        slots.push({ key: `g${place}`, kind: 'symbol', digit: 0, text: part.value, rank: 1 - 2 * place });
      } else if (part.type === 'decimal') {
        slots.push({ key: 'd', kind: 'symbol', digit: 0, text: part.value, rank: 0.5 });
      } else {
        const before = first < 0 || index < first;
        const name = `${before ? 'p' : 's'}-${part.type}`;
        counts[name] = (counts[name] || 0) + 1;
        slots.push({
          key: `${name}-${counts[name]}`,
          kind: 'symbol',
          digit: 0,
          text: part.value,
          rank: before ? -10000 - (first - index) : 10000 + (index - last),
        });
      }
    });
    return slots;
  };

  const makeItem = (slot, position, shown) => ({
    kind: slot.kind,
    rank: slot.rank,
    pos: position,
    vel: 0,
    target: position,
    shown,
    shownVel: 0,
    shownTarget: shown,
    wait: 0,
    exiting: false,
    natural: 0,
    el: null,
    sizer: null,
    numerals: null,
    strip: null,
    blur: null,
    filter: '',
    blurred: false,
  });

  function createRollingCounter(hostEl, options = {}) {
    if (!hostEl) return null;

    const {
      value = 0,
      locale = 'pt-BR',
      format,
      decimals,
      minDigits = 2,
      prefix,
      suffix,
      direction = 'down',
      duration = 0.7,
      bounce = 0.2,
      stagger = 0.04,
      motionBlur = true,
      intro = true,
      fade = 0.3,
      fontSize = 'inherit',
      fontWeight = 'inherit',
      textColor = 'inherit',
      gap = 0,
      padding = 0,
      tabular = true,
      className = '',
    } = options;

    const blurId = `rb-ctr-${++instanceCounter}`;
    const fmtOptions = { ...(format || {}) };
    if (decimals !== undefined) {
      const fixed = clamp(Math.round(decimals), 0, 20);
      fmtOptions.minimumFractionDigits = fixed;
      fmtOptions.maximumFractionDigits = fixed;
    }
    if (minDigits > 1) fmtOptions.minimumIntegerDigits = clamp(Math.round(minDigits), 1, 21);

    const formatter = createFormatter(locale, fmtOptions);
    const digits = digitsFor(formatter);
    const settings = {
      direction: DIRECTIONS.includes(direction) ? direction : 'auto',
      duration: Math.max(0.05, duration),
      bounce: clamp(bounce, 0, 0.9),
      stagger: Math.max(0, stagger),
      motionBlur: Boolean(motionBlur),
      tabular: Boolean(tabular),
    };

    const normalize = (v) => (typeof v === 'number' ? (Object.is(v, -0) ? 0 : v) : Number(v));
    let currentValue = normalize(value);

    // Build root DOM structure
    const root = document.createElement('span');
    root.className = [ROOT, className].filter(Boolean).join(' ');
    root.style.fontSize = typeof fontSize === 'number' ? `${fontSize}px` : fontSize;
    root.style.fontWeight = fontWeight;
    root.style.color = textColor;
    if (settings.tabular) root.style.fontVariantNumeric = 'tabular-nums';
    root.style.setProperty('--counter-fade', `${Math.max(0, fade)}em`);
    root.style.setProperty('--counter-gap', `${Math.max(0, gap)}px`);
    root.style.setProperty('--counter-padding', `${Math.max(0, padding)}px`);

    const sr = document.createElement('span');
    sr.className = SR;
    const row = document.createElement('span');
    row.className = ROW;
    row.setAttribute('aria-hidden', 'true');

    const measureRow = document.createElement('span');
    measureRow.className = MEASURE;
    measureRow.setAttribute('aria-hidden', 'true');
    digits.forEach((char) => {
      const sp = document.createElement('span');
      sp.textContent = char;
      measureRow.appendChild(sp);
    });

    const prefixNode =
      prefix !== undefined && prefix !== null && prefix !== false
        ? Object.assign(document.createElement('span'), { className: AFFIX, textContent: String(prefix) })
        : null;
    const suffixNode =
      suffix !== undefined && suffix !== null && suffix !== false
        ? Object.assign(document.createElement('span'), { className: AFFIX, textContent: String(suffix) })
        : null;

    if (prefixNode) row.appendChild(prefixNode);
    if (suffixNode) row.appendChild(suffixNode);

    root.appendChild(sr);
    root.appendChild(row);
    root.appendChild(measureRow);

    hostEl.textContent = '';
    hostEl.appendChild(root);

    const engine = { items: new Map(), raf: 0, last: 0, widths: [], em: 16 };
    let list = [];
    let resizeObserver = null;
    let introObserver = null;
    let alive = true;

    function createSlotElement(slot, startPos) {
      if (slot.kind === 'digit') {
        const el = document.createElement('span');
        el.dataset.slot = slot.key;
        el.className = DIGIT;

        const sizer = document.createElement('span');
        sizer.className = SIZER;
        sizer.textContent = digits[slot.digit];

        const win = document.createElement('span');
        win.className = WINDOW;
        win.style.maskImage = MASK;
        win.style.webkitMaskImage = MASK;

        const strip = document.createElement('span');
        strip.className = STRIP;
        strip.dataset.strip = '';

        const numerals = digits.map((char, n) => {
          const num = document.createElement('span');
          num.className = NUMERAL;
          num.dataset.numeral = '';
          num.textContent = char;
          num.style.transform = `translateY(${(wrap(n - startPos) * 100).toFixed(3)}%)`;
          strip.appendChild(num);
          return num;
        });

        win.appendChild(strip);
        el.appendChild(sizer);
        el.appendChild(win);

        let blur = null;
        let filterId = '';
        if (settings.motionBlur) {
          filterId = `${blurId}-${slot.key}`;
          const svg = document.createElementNS(SVG_NS, 'svg');
          svg.setAttribute('class', BLUR);
          svg.setAttribute('aria-hidden', 'true');
          const filter = document.createElementNS(SVG_NS, 'filter');
          filter.setAttribute('id', filterId);
          filter.setAttribute('x', '-10%');
          filter.setAttribute('y', '-50%');
          filter.setAttribute('width', '120%');
          filter.setAttribute('height', '200%');
          filter.setAttribute('color-interpolation-filters', 'sRGB');
          blur = document.createElementNS(SVG_NS, 'feGaussianBlur');
          blur.setAttribute('stdDeviation', '0 0');
          filter.appendChild(blur);
          svg.appendChild(filter);
          el.appendChild(svg);
        }

        return { el, sizer, numerals, strip, blur, filter: filterId };
      }

      const el = document.createElement('span');
      el.dataset.slot = slot.key;
      el.className = SYMBOL;
      const text = document.createElement('span');
      text.className = SYMBOL_TEXT;
      text.textContent = slot.text;
      el.appendChild(text);
      return { el, sizer: null, numerals: null, strip: null, blur: null, filter: '' };
    }

    function paint(item) {
      const el = item.el;
      if (!el) return;
      const shown = clamp(item.shown, 0, 1);
      const resting = item.pos === item.target && item.vel === 0;
      if (item.kind === 'digit') {
        item.numerals?.forEach((numeral, n) => {
          numeral.style.transform = `translateY(${(wrap(n - item.pos) * 100).toFixed(3)}%)`;
        });
        if (shown >= 1 && (settings.tabular || resting)) {
          el.style.width = '';
        } else {
          const at = mod(item.pos, 10);
          const low = Math.floor(at);
          const from = engine.widths[low % 10] ?? 0;
          const to = engine.widths[(low + 1) % 10] ?? from;
          el.style.width = `${((from + (to - from) * (at - low)) * shown).toFixed(2)}px`;
        }
        if (item.blur && item.strip) {
          const radius = settings.motionBlur ? clamp((Math.abs(item.vel) - 3) * 0.006, 0, 0.09) * engine.em : 0;
          if (radius > 0.25) {
            item.blur.setAttribute('stdDeviation', `0 ${radius.toFixed(2)}`);
            if (!item.blurred) {
              item.strip.style.filter = `url(#${item.filter})`;
              item.blurred = true;
            }
          } else if (item.blurred) {
            item.strip.style.filter = '';
            item.blurred = false;
          }
        }
      } else {
        el.style.width = shown >= 1 ? '' : `${(item.natural * shown).toFixed(2)}px`;
      }
      el.style.setProperty('--counter-shown', shown >= 1 ? '' : shown.toFixed(3));
    }

    function syncDom(nextSlots) {
      const frag = document.createDocumentFragment();
      nextSlots.forEach((slot) => {
        const item = engine.items.get(slot.key);
        if (!item) return;
        if (!item.el) {
          const built = createSlotElement(slot, item.pos);
          item.el = built.el;
          item.sizer = built.sizer;
          item.numerals = built.numerals;
          item.strip = built.strip;
          item.blur = built.blur;
          item.filter = built.filter;
        } else if (item.kind === 'digit' && item.sizer) {
          item.sizer.textContent = digits[slot.digit];
        } else if (item.kind === 'symbol' && item.el.firstElementChild) {
          item.el.firstElementChild.textContent = slot.text;
        }
        frag.appendChild(item.el);
      });

      // Clear between prefix and suffix
      const keep = new Set([prefixNode, suffixNode].filter(Boolean));
      Array.from(row.childNodes).forEach((node) => {
        if (!keep.has(node)) row.removeChild(node);
      });
      if (suffixNode) row.insertBefore(frag, suffixNode);
      else row.appendChild(frag);

      nextSlots.forEach((slot) => {
        const item = engine.items.get(slot.key);
        if (!item) return;
        if (item.kind === 'symbol' && (item.shown < 1 || item.shownTarget < 1)) {
          item.natural = item.el?.firstElementChild?.getBoundingClientRect().width ?? 0;
        }
        paint(item);
      });
    }

    function frame(now) {
      engine.raf = 0;
      if (!alive) return;
      const elapsed = clamp((now - engine.last) / 1000, 0, 1 / 20);
      engine.last = now;
      const reduced = prefersReduced();
      const omega = TAU / settings.duration;
      const zeta = 1 - settings.bounce;
      const presence = TAU / (settings.duration * 0.85);
      const done = [];
      let busy = false;

      engine.items.forEach((item, key) => {
        if (reduced) {
          item.wait = 0;
          item.pos = item.target;
          item.vel = 0;
          item.shown = item.shownTarget;
          item.shownVel = 0;
        } else {
          let left = elapsed;
          if (item.wait > 0) {
            const used = Math.min(item.wait, left);
            item.wait -= used;
            left -= used;
          }
          if (left > 0) {
            const steps = Math.ceil(left * 240);
            const dt = left / steps;
            for (let i = 0; i < steps; i++) {
              item.vel += (-omega * omega * (item.pos - item.target) - 2 * zeta * omega * item.vel) * dt;
              item.pos += item.vel * dt;
              item.shownVel +=
                (-presence * presence * (item.shown - item.shownTarget) - 2 * presence * item.shownVel) * dt;
              item.shown += item.shownVel * dt;
            }
          }
        }
        const settled =
          item.wait <= 0 &&
          Math.abs(item.pos - item.target) < 0.002 &&
          Math.abs(item.vel) < 0.02 &&
          Math.abs(item.shown - item.shownTarget) < 0.002 &&
          Math.abs(item.shownVel) < 0.02;
        if (settled) {
          item.target = mod(Math.round(item.target), 10);
          item.pos = item.target;
          item.vel = 0;
          item.shown = item.shownTarget;
          item.shownVel = 0;
          if (item.exiting) done.push(key);
        } else {
          busy = true;
        }
        paint(item);
      });

      if (done.length) {
        done.forEach((key) => {
          const item = engine.items.get(key);
          item?.el?.remove();
          engine.items.delete(key);
        });
        list = list.filter((slot) => !done.includes(slot.key));
      }
      if (busy) engine.raf = requestAnimationFrame(frame);
    }

    function kick() {
      if (!alive || engine.raf) return;
      engine.last = performance.now();
      engine.raf = requestAnimationFrame(frame);
    }

    function measure() {
      if (!alive) return;
      engine.widths = Array.from(measureRow.children).map((child) => child.getBoundingClientRect().width);
      engine.em = parseFloat(getComputedStyle(root).fontSize) || 16;
    }

    function updateLabel(val) {
      sr.textContent = `${prefix || ''}${formatter.format(val)}${suffix || ''}`;
    }

    function update(nextValue) {
      if (!alive) return;
      const amount = normalize(nextValue);
      const previous = currentValue;
      currentValue = amount;
      const slots = slotsFor(formatter, digits, amount);
      updateLabel(amount);

      const trend =
        settings.direction !== 'auto'
          ? settings.direction
          : Math.abs(amount) > Math.abs(previous)
            ? 'up'
            : Math.abs(amount) < Math.abs(previous)
              ? 'down'
              : 'shortest';

      const nextSet = new Set(slots.map((s) => s.key));
      const moving = [];

      slots.forEach((slot) => {
        let item = engine.items.get(slot.key);
        if (!item) {
          item = makeItem(slot, 0, 0);
          engine.items.set(slot.key, item);
        }
        item.exiting = false;
        item.shownTarget = 1;
        item.rank = slot.rank;
        if (slot.kind !== 'digit') return;
        const step = stepBetween(mod(Math.round(item.target), 10), slot.digit, trend);
        if (step !== 0 || item.shown < 1) {
          item.target += step;
          moving.push(item);
        }
      });

      engine.items.forEach((item, key) => {
        if (nextSet.has(key) || item.exiting) return;
        item.exiting = true;
        item.shownTarget = 0;
        if (item.kind !== 'digit') return;
        item.target += stepBetween(mod(Math.round(item.target), 10), 0, trend);
        moving.push(item);
      });

      moving
        .sort((a, b) => b.rank - a.rank)
        .forEach((item, order) => {
          item.wait = order * settings.stagger;
        });

      engine.items.forEach((item, key) => {
        if (item.kind !== 'symbol' || key[0] !== 'g') return;
        const owner = engine.items.get(`i${key.slice(1)}`);
        if (owner && (owner.shown < 1 || owner.shownTarget < 1)) item.wait = owner.wait;
      });

      const merged = [...slots];
      list.forEach((slot) => {
        if (!nextSet.has(slot.key)) merged.push(slot);
      });
      merged.sort((a, b) => a.rank - b.rank);
      list = merged;
      syncDom(list);
      kick();
    }

    // Initial mount
    const initialSlots = slotsFor(formatter, digits, currentValue);
    initialSlots.forEach((slot) => {
      engine.items.set(slot.key, makeItem(slot, slot.kind === 'digit' ? slot.digit : 0, 1));
    });
    list = initialSlots;
    updateLabel(currentValue);
    syncDom(list);
    measure();
    document.fonts?.ready?.then(measure).catch(() => {});

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(measure);
      resizeObserver.observe(measureRow);
    }

    // Intro spin when scrolled into view
    if (intro && !prefersReduced()) {
      const spin = () => {
        if (!alive) return;
        const turn = settings.direction === 'down' ? -10 : 10;
        Array.from(engine.items.values())
          .filter((item) => item.kind === 'digit' && !item.exiting)
          .sort((a, b) => a.rank - b.rank)
          .forEach((item, order) => {
            item.target += turn;
            item.wait = order * settings.stagger;
          });
        kick();
      };

      if (typeof IntersectionObserver !== 'undefined') {
        introObserver = new IntersectionObserver(
          (entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;
            introObserver?.disconnect();
            spin();
          },
          { threshold: 0.35 }
        );
        introObserver.observe(root);
      } else {
        spin();
      }
    }

    return {
      update,
      getValue: () => currentValue,
      destroy() {
        alive = false;
        cancelAnimationFrame(engine.raf);
        resizeObserver?.disconnect();
        introObserver?.disconnect();
      },
    };
  }

  window.createRollingCounter = createRollingCounter;
})();
