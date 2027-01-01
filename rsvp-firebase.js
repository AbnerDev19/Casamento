import {
  auth,
  db,
  OperationType,
  handleFirestoreError,
  signInWithGoogle,
  normalizePersonName,
  normalizePhoneDigits,
  onAuthStateChanged,
  signOut,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  serverTimestamp,
} from './firebase-client.js';

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+[.][a-zA-Z]{2,}$/;
const DEFAULT_LOADED_NOTICE =
  'Sua confirmação já está salva. Você pode revisar ou atualizar os dados abaixo.';

if (typeof window !== 'undefined') {
  window.__rsvpFirebaseReady = true;
  window.dispatchEvent(new CustomEvent('rsvp:firebase-ready'));
}

function initFirebaseRsvp() {
  const form = document.getElementById('rsvpForm');
  const nomeInput = document.getElementById('rsvpNome');
  const authBar = document.getElementById('rsvpAuthBar');
  const authEmail = document.getElementById('rsvpAuthEmail');
  const switchBtn = document.getElementById('rsvpSwitchAccount');
  const loadedNotice = document.getElementById('rsvpLoadedNotice');
  const countersWrap = document.getElementById('rsvpCountersWrap');
  const guestNamesWrap = document.getElementById('rsvpGuestNamesWrap');
  const errorEl = document.getElementById('rsvpErr');
  const openTabWrap = document.getElementById('rsvpOpenTabWrap');
  const openTabLink = document.getElementById('rsvpOpenTab');
  const fallbackWaLink = document.getElementById('rsvpFallbackWa');
  const submitBtn = document.getElementById('rsvpSubmit');
  const successEl = document.getElementById('rsvpSuccess');
  const guestNameEl = document.getElementById('rsvpGuestName');
  const successScriptEl = document.getElementById('rsvpSuccessScript');
  const successNoteEl = document.getElementById('rsvpSuccessNote');
  const waLinkEl = document.getElementById('rsvpWaLink');
  const resetBtn = document.getElementById('rsvpReset');

  if (!form || !nomeInput || !errorEl || !submitBtn || !successEl) return;

  const recipient = (form.dataset.wa || '5561981150683').trim();
  const defaultSubmitLabel = 'Confirmar presença';
  let savedCounts = { adults: 1, children: 0 };
  let isSubmitting = false;
  let authSeq = 0;
  let lastUid = null;

  function getAttendingValue() {
    const checked = form.querySelector('input[name="attending"]:checked');
    return !checked || checked.value === 'yes';
  }

  function setAttendingValue(attending) {
    const targetVal = attending ? 'yes' : 'no';
    const radio = form.querySelector(`input[name="attending"][value="${targetVal}"]`);
    if (radio) radio.checked = true;
    applyAttendingVisibility(attending);
  }

  function applyAttendingVisibility(attending) {
    const adultosInput = form.elements.adultos;
    const criancasInput = form.elements.criancas;
    const guestNamesInput = form.elements.guestNames;

    if (!attending) {
      const currentAdults = Math.max(0, Math.min(20, Number(adultosInput?.value) || 0));
      const currentChildren = Math.max(0, Math.min(20, Number(criancasInput?.value) || 0));
      if (currentAdults + currentChildren >= 1) {
        savedCounts = { adults: currentAdults, children: currentChildren };
      }
      if (countersWrap) countersWrap.hidden = true;
      if (guestNamesWrap) guestNamesWrap.hidden = true;
      if (adultosInput) adultosInput.value = '0';
      if (criancasInput) criancasInput.value = '0';
      if (!isSubmitting) submitBtn.textContent = 'Enviar aviso de ausência';
    } else {
      if (countersWrap) countersWrap.hidden = false;
      if (guestNamesWrap) guestNamesWrap.hidden = false;
      const currentAdults = Math.max(0, Math.min(20, Number(adultosInput?.value) || 0));
      const currentChildren = Math.max(0, Math.min(20, Number(criancasInput?.value) || 0));
      if (currentAdults + currentChildren < 1) {
        const restoreAdults = savedCounts.adults + savedCounts.children >= 1 ? savedCounts.adults : 1;
        const restoreChildren = savedCounts.adults + savedCounts.children >= 1 ? savedCounts.children : 0;
        if (adultosInput) adultosInput.value = String(restoreAdults);
        if (criancasInput) criancasInput.value = String(restoreChildren);
      }
      if (!isSubmitting) submitBtn.textContent = defaultSubmitLabel;
    }
    if (guestNamesInput) {
      guestNamesInput.disabled = !attending;
    }
  }

  function resetRsvpState() {
    form.reset();
    savedCounts = { adults: 1, children: 0 };
    successEl.hidden = true;
    form.hidden = false;
    if (loadedNotice) {
      loadedNotice.textContent = DEFAULT_LOADED_NOTICE;
      loadedNotice.hidden = true;
    }
    errorEl.textContent = '';
    hideFallbacks();
    setAttendingValue(true);
  }

  function buildWhatsAppUrl(payload) {
    if (!/^[1-9]\d{9,14}$/.test(recipient)) return '';
    const lines = payload.attending
      ? [
          'Olá! Confirmo presença no casamento de Matheus & Daiara.',
          'Data: 04/09/2027 · Chegada sugerida: 16h30 · Cerimônia: 17h (Conexão Hall)',
          `Nome: ${payload.fullName}`,
          `E-mail: ${payload.email}`,
          `Celular: ${payload.phone}`,
          `Adultos: ${payload.adults}`,
          `Crianças: ${payload.children}`,
        ]
      : [
          'Olá! Infelizmente não poderei comparecer ao casamento de Matheus & Daiara em 04/09/2027.',
          `Nome: ${payload.fullName}`,
          `E-mail: ${payload.email}`,
          `Celular: ${payload.phone}`,
        ];
    if (payload.attending && payload.guestNames) {
      lines.push(`Acompanhantes: ${payload.guestNames}`);
    }
    if (payload.message) {
      lines.push(`Recado: ${payload.message}`);
    }
    return `https://wa.me/${recipient}?text=${encodeURIComponent(lines.join('\n'))}`;
  }

  function hideFallbacks() {
    if (openTabWrap) openTabWrap.hidden = true;
    if (fallbackWaLink) fallbackWaLink.hidden = true;
  }

  function showFallbacks(standaloneUrl, waUrl) {
    if (!openTabWrap) return;
    if (openTabLink && standaloneUrl) {
      openTabLink.href = standaloneUrl;
    }
    if (fallbackWaLink) {
      if (waUrl) {
        fallbackWaLink.href = waUrl;
        fallbackWaLink.hidden = false;
      } else {
        fallbackWaLink.hidden = true;
      }
    }
    openTabWrap.hidden = false;
  }

  function prefillFromDoc(data) {
    if (!data) return;
    nomeInput.value = data.fullName || '';
    if (form.elements.email) form.elements.email.value = data.email || '';
    if (form.elements.tel) form.elements.tel.value = data.phone || '';
    const attending = data.attending !== false;
    const adults = Number.isInteger(data.adults) ? data.adults : Math.max(0, Math.min(20, Number(data.adults) || 0));
    const children = Number.isInteger(data.children) ? data.children : Math.max(0, Math.min(20, Number(data.children) || 0));
    if (attending && adults + children >= 1) {
      savedCounts = { adults, children };
    }
    if (form.elements.adultos) form.elements.adultos.value = String(attending ? adults : 0);
    if (form.elements.criancas) form.elements.criancas.value = String(attending ? children : 0);
    if (form.elements.guestNames) form.elements.guestNames.value = data.guestNames || '';
    if (form.elements.message) form.elements.message.value = data.message || '';
    setAttendingValue(attending);
    form.classList.add('is-expanded');
    if (loadedNotice) {
      loadedNotice.textContent = DEFAULT_LOADED_NOTICE;
      loadedNotice.hidden = false;
    }
  }

  function collectAndValidate() {
    const data = new FormData(form);
    const fullName = String(data.get('nome') || '').trim();
    const normalizedName = normalizePersonName(fullName);
    const email = String(data.get('email') || '').trim().toLowerCase();
    const phone = String(data.get('tel') || '').trim();
    const phoneDigits = normalizePhoneDigits(phone);
    const attending = getAttendingValue();
    const rawAdults = Number(data.get('adultos'));
    const rawChildren = Number(data.get('criancas'));
    const adults = attending ? (Math.round(Number.isFinite(rawAdults) ? rawAdults : 0) || 0) : 0;
    const children = attending ? (Math.round(Number.isFinite(rawChildren) ? rawChildren : 0) || 0) : 0;
    const guestNames = attending ? String(form.elements.guestNames?.value || '').trim() : '';
    const message = String(data.get('message') || '').trim();

    if (!fullName || fullName.length > 120 || !normalizedName || normalizedName.length > 120) {
      return { error: 'Informe seu nome completo (até 120 caracteres).' };
    }
    if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) {
      return { error: 'Informe um endereço de e-mail válido.' };
    }
    if (phone.length < 8 || phone.length > 30 || phoneDigits.length < 10 || phoneDigits.length > 15) {
      return { error: 'Informe seu celular completo com DDD.' };
    }
    if (!Number.isInteger(adults) || adults < 0 || adults > 20 || !Number.isInteger(children) || children < 0 || children > 20) {
      return { error: 'As quantidades de adultos e crianças devem ficar entre 0 e 20.' };
    }
    if (attending && adults + children < 1) {
      return { error: 'Informe ao menos uma pessoa para confirmar presença.' };
    }
    if (guestNames.length > 400) {
      return { error: 'Os nomes dos acompanhantes devem ter no máximo 400 caracteres.' };
    }
    if (message.length > 500) {
      return { error: 'O recado aos noivos deve ter no máximo 500 caracteres.' };
    }

    return {
      payload: {
        fullName,
        normalizedName,
        email,
        phone,
        phoneDigits,
        attending,
        adults,
        children,
        guestNames,
        message,
      },
    };
  }

  function mapAuthErrorMessage(errorCode) {
    if (errorCode === 'auth/popup-blocked' || errorCode === 'auth/iframe-popup-failed') {
      return 'O navegador bloqueou a janela de validação com o Google. Abra esta página em uma nova aba ou envie pelo WhatsApp.';
    }
    if (errorCode === 'auth/popup-closed-by-user' || errorCode === 'auth/cancelled-popup-request') {
      return 'A validação com o Google foi cancelada antes de concluir. Tente novamente ou use o WhatsApp.';
    }
    if (errorCode === 'auth/unauthorized-domain') {
      return 'Este endereço ainda está sendo autorizado para login com o Google. Tente em instantes ou avise pelo WhatsApp.';
    }
    return 'Não foi possível validar sua conta Google agora. Tente novamente em uma nova aba ou envie pelo WhatsApp.';
  }

  form.querySelectorAll('input[name="attending"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      applyAttendingVisibility(getAttendingValue());
      errorEl.textContent = '';
    });
  });

  form.addEventListener('input', () => {
    hideFallbacks();
  });

  onAuthStateChanged(auth, async (user) => {
    const seq = ++authSeq;

    if (!user) {
      if (authBar) authBar.hidden = true;
      if (authEmail) authEmail.textContent = '';
      if (lastUid !== null || !successEl.hidden) {
        resetRsvpState();
      } else if (loadedNotice) {
        loadedNotice.hidden = true;
      }
      lastUid = null;
      return;
    }

    const switchedUser = lastUid !== null && lastUid !== user.uid;
    lastUid = user.uid;

    if (switchedUser) {
      resetRsvpState();
    }

    if (authBar) authBar.hidden = false;
    if (authEmail) authEmail.textContent = user.email || user.displayName || 'Conta Google';

    if (!isSubmitting && successEl.hidden && form.elements.email && !form.elements.email.value.trim() && user.email) {
      form.elements.email.value = user.email;
    }

    if (isSubmitting || !successEl.hidden) return;

    const rsvpRef = doc(db, 'rsvps', user.uid);
    try {
      const snap = await getDoc(rsvpRef);
      if (seq !== authSeq || isSubmitting || !successEl.hidden) return;
      if (snap.exists()) {
        prefillFromDoc(snap.data());
      } else if (loadedNotice) {
        loadedNotice.hidden = true;
      }
    } catch (err) {
      console.warn('Não foi possível carregar confirmação anterior:', err);
    }
  });

  switchBtn?.addEventListener('click', async () => {
    if (switchBtn.disabled) return;
    switchBtn.disabled = true;
    resetRsvpState();
    try {
      try {
        await signOut(auth);
      } catch {
        // ignore sign-out errors
      }
      const res = await signInWithGoogle();
      if (!res.user && res.errorCode && res.errorCode !== 'redirecting-localhost' && res.errorCode !== 'auth/popup-closed-by-user') {
        errorEl.textContent = mapAuthErrorMessage(res.errorCode);
        showFallbacks(res.standaloneUrl || window.location.href, '');
      }
    } finally {
      switchBtn.disabled = false;
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (isSubmitting) return;

    form.classList.add('is-expanded');
    errorEl.textContent = '';
    hideFallbacks();

    const { error, payload } = collectAndValidate();
    if (error || !payload) {
      errorEl.textContent = error || 'Revise os campos informados.';
      return;
    }

    const waUrl = buildWhatsAppUrl(payload);
    isSubmitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Salvando...';

    try {
      let user = auth.currentUser;
      if (!user) {
        const authRes = await signInWithGoogle();
        if (authRes.errorCode === 'redirecting-localhost') {
          return;
        }
        if (!authRes.user) {
          errorEl.textContent = mapAuthErrorMessage(authRes.errorCode);
          showFallbacks(authRes.standaloneUrl || window.location.href, waUrl);
          return;
        }
        user = authRes.user;
      }

      const rsvpPath = `rsvps/${user.uid}`;
      const rsvpRef = doc(db, 'rsvps', user.uid);
      let exists = false;
      try {
        const existingSnap = await getDoc(rsvpRef);
        exists = existingSnap.exists();
      } catch (readErr) {
        handleFirestoreError(readErr, OperationType.GET, rsvpPath);
      }

      try {
        if (exists) {
          await updateDoc(rsvpRef, {
            fullName: payload.fullName,
            normalizedName: payload.normalizedName,
            email: payload.email,
            phone: payload.phone,
            phoneDigits: payload.phoneDigits,
            attending: payload.attending,
            adults: payload.adults,
            children: payload.children,
            guestNames: payload.guestNames,
            message: payload.message,
            source: 'site',
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(rsvpRef, {
            fullName: payload.fullName,
            normalizedName: payload.normalizedName,
            email: payload.email,
            phone: payload.phone,
            phoneDigits: payload.phoneDigits,
            attending: payload.attending,
            adults: payload.adults,
            children: payload.children,
            guestNames: payload.guestNames,
            message: payload.message,
            source: 'site',
            submittedByUid: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (writeErr) {
        handleFirestoreError(writeErr, exists ? OperationType.UPDATE : OperationType.CREATE, rsvpPath);
      }

      if (guestNameEl) guestNameEl.textContent = payload.fullName;
      if (successScriptEl) {
        successScriptEl.textContent = payload.attending
          ? 'Que alegria celebrar com você!'
          : 'Agradecemos por nos avisar!';
      }
      if (successNoteEl) {
        successNoteEl.textContent = payload.attending
          ? 'Sua presença foi salva na lista dos noivos. Estamos animados para te ver em 04/09/2027!'
          : 'Sua resposta foi registrada na lista dos noivos. Sentiremos sua falta neste dia especial.';
      }
      if (waLinkEl) {
        if (waUrl) waLinkEl.href = waUrl;
        const waLinkLabel = waLinkEl.querySelector('span');
        if (waLinkLabel) waLinkLabel.textContent = 'Avisar também no WhatsApp';
      }
      if (loadedNotice) loadedNotice.hidden = true;

      form.hidden = true;
      successEl.hidden = false;
      successEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (err) {
      console.error('Erro ao registrar confirmação:', err);
      errorEl.textContent = 'Não foi possível salvar agora. Tente novamente em instantes ou envie sua confirmação pelo WhatsApp.';
      showFallbacks(window.location.href, waUrl);
    } finally {
      isSubmitting = false;
      submitBtn.disabled = false;
      submitBtn.textContent = getAttendingValue() ? defaultSubmitLabel : 'Enviar aviso de ausência';
    }
  });

  resetBtn?.addEventListener('click', () => {
    successEl.hidden = true;
    form.hidden = false;
    form.classList.add('is-expanded');
    applyAttendingVisibility(getAttendingValue());
    nomeInput.focus({ preventScroll: true });
  });

  applyAttendingVisibility(getAttendingValue());
  submitBtn.disabled = false;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initFirebaseRsvp, { once: true });
} else {
  initFirebaseRsvp();
}
