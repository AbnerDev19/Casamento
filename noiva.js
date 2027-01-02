import {
  auth,
  db,
  SUPER_ADMIN_EMAIL,
  OperationType,
  logFirestoreError,
  signInWithGoogle,
  normalizePersonName,
  normalizePhoneDigits,
  formatDateTimePtBr,
  onAuthStateChanged,
  signOut,
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
} from './firebase-client.js';

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+[.][a-zA-Z]{2,}$/;
const UNLINKED_SENTINEL = '__unlinked__';

const state = {
  user: null,
  isSuperAdmin: false,
  guests: [],
  rsvps: [],
  organizers: [],
  activeTab: 'all',
  search: '',
  groupFilter: '',
  unsubscribers: [],
  matchResult: { guestRows: [], unmatchedRsvps: [], byGuestId: new Map(), byRsvpId: new Map() },
};

const els = {};

function cacheElements() {
  const ids = [
    'brideAuthSection',
    'brideLoadingSection',
    'brideDeniedSection',
    'brideDeniedEmail',
    'brideDeniedSignOutBtn',
    'brideDashboard',
    'brideUserChip',
    'brideUserEmail',
    'brideSignOutBtn',
    'brideLoginBtn',
    'brideAuthErr',
    'brideOpenTabWrap',
    'brideOpenTab',
    'brideToast',
    'addGuestBtn',
    'importGuestsBtn',
    'addManualRsvpBtn',
    'copyRsvpLinkBtn',
    'exportCsvBtn',
    'kpiTotalList',
    'kpiTotalListMeta',
    'kpiConfirmedPeople',
    'kpiConfirmedMeta',
    'kpiPendingCount',
    'kpiPendingMeta',
    'kpiDeclinedCount',
    'kpiDeclinedMeta',
    'kpiUnmatchedCount',
    'kpiUnmatchedMeta',
    'unmatchedAlert',
    'unmatchedAlertList',
    'tabCountAll',
    'tabCountConfirmed',
    'tabCountPending',
    'tabCountDeclined',
    'tabCountRsvps',
    'searchInput',
    'groupFilter',
    'listContainer',
    'organizersSection',
    'addOrganizerForm',
    'organizerFormErr',
    'organizersList',
    'guestModal',
    'guestModalTitle',
    'guestForm',
    'guestFormErr',
    'guestSaveBtn',
    'groupSuggestions',
    'importModal',
    'importForm',
    'importFileInput',
    'importTextarea',
    'importDefaultGroup',
    'importPreview',
    'importFormErr',
    'importSaveBtn',
    'rsvpModal',
    'rsvpModalTitle',
    'manualRsvpForm',
    'manualLinkGuestWrap',
    'manualRsvpGuestSelect',
    'manualEmailLabel',
    'manualPhoneLabel',
    'manualRsvpAttending',
    'manualAdultsWrap',
    'manualChildrenWrap',
    'manualGuestNamesWrap',
    'manualRsvpErr',
    'manualRsvpSaveBtn',
    'linkModal',
    'linkForm',
    'linkRsvpLabel',
    'linkTargetSelect',
    'linkFormErr',
    'linkSaveBtn',
  ];
  ids.forEach((id) => {
    els[id] = document.getElementById(id);
  });
}

let toastTimer = 0;
function showToast(message) {
  if (!els.brideToast) return;
  els.brideToast.textContent = message;
  els.brideToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.brideToast.hidden = true;
  }, 3600);
}

function setView(view) {
  if (els.brideAuthSection) els.brideAuthSection.hidden = view !== 'auth';
  if (els.brideLoadingSection) els.brideLoadingSection.hidden = view !== 'loading';
  if (els.brideDeniedSection) els.brideDeniedSection.hidden = view !== 'denied';
  if (els.brideDashboard) els.brideDashboard.hidden = view !== 'dashboard';
}

function clearSubscriptions() {
  state.unsubscribers.forEach((unsub) => {
    try {
      unsub();
    } catch {
      // ignore unsubscribe error
    }
  });
  state.unsubscribers = [];
}

function clearDashboardData() {
  state.guests = [];
  state.rsvps = [];
  state.organizers = [];
  state.matchResult = { guestRows: [], unmatchedRsvps: [], byGuestId: new Map(), byRsvpId: new Map() };
  if (els.listContainer) els.listContainer.innerHTML = '';
  if (els.unmatchedAlertList) els.unmatchedAlertList.innerHTML = '';
  if (els.unmatchedAlert) els.unmatchedAlert.hidden = true;
  if (els.organizersList) els.organizersList.innerHTML = '';
  if (els.organizersSection) els.organizersSection.hidden = true;
}

function normalizeIntInput(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return NaN;
  return Math.round(num) || 0;
}

function mapAuthError(code) {
  if (code === 'auth/popup-blocked' || code === 'auth/iframe-popup-failed') {
    return 'O navegador bloqueou a janela de login do Google. Abra esta página em uma nova aba para entrar.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'O login foi cancelado antes de concluir. Tente novamente.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'Este endereço ainda está sendo liberado para login. Aguarde um instante e tente novamente.';
  }
  return 'Não foi possível entrar agora. Tente novamente ou abra em uma nova aba.';
}

function toWaHref(phoneDigits, message) {
  let digits = normalizePhoneDigits(phoneDigits);
  if (digits.startsWith('0') && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }
  if (digits.length < 10) return '';
  const withCountry = digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
  return message
    ? `https://wa.me/${withCountry}?text=${encodeURIComponent(message)}`
    : `https://wa.me/${withCountry}`;
}

function getConfirmUrl() {
  try {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      return `${window.location.origin}/confirmar`;
    }
    return new URL('confirmar.html', window.location.href).href;
  } catch {
    return 'confirmar.html';
  }
}

async function copyRsvpLink() {
  const url = getConfirmUrl();
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url);
    } else {
      const temp = document.createElement('textarea');
      temp.value = url;
      temp.setAttribute('readonly', '');
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      document.execCommand('copy');
      temp.remove();
    }
    showToast('Link de confirmação copiado! Cole no WhatsApp dos convidados.');
  } catch {
    showToast(`Copie o link: ${url}`);
  }
}

function firstAndLastToken(normalizedName) {
  const parts = String(normalizedName || '').split(' ').filter(Boolean);
  if (parts.length < 2) return null;
  return `${parts[0]}|${parts[parts.length - 1]}`;
}

function canonicalNormalizedName(record) {
  return normalizePersonName(record?.fullName || record?.normalizedName || '');
}

function extractSubscriberDigits(digits) {
  let d = digits;
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    d = d.slice(2);
  }
  if (d.startsWith('0') && (d.length === 11 || d.length === 12)) {
    d = d.slice(1);
  }
  if (d.length === 10 || d.length === 11) {
    return { ddd: d.slice(0, 2), subscriber: d.slice(2) };
  }
  return { ddd: '', subscriber: d };
}

function phoneTailMatch(aDigits, bDigits) {
  const a = normalizePhoneDigits(aDigits);
  const b = normalizePhoneDigits(bDigits);
  if (a.length < 8 || b.length < 8) return false;
  const pa = extractSubscriberDigits(a);
  const pb = extractSubscriberDigits(b);
  if (pa.ddd && pb.ddd && pa.ddd !== pb.ddd) return false;
  const sa = pa.subscriber;
  const sb = pb.subscriber;
  if (sa.length >= 9 && sb.length >= 9) {
    return sa.slice(-9) === sb.slice(-9);
  }
  if (sa.length === 8 && sb.length === 8) {
    return sa === sb;
  }
  const longer = sa.length > sb.length ? sa : sb;
  const shorter = sa.length > sb.length ? sb : sa;
  return (
    shorter.length === 8 &&
    /^[6-9]/.test(shorter) &&
    longer.slice(-9).startsWith('9') &&
    longer.slice(-8) === shorter
  );
}

function computeMatches(guests, rsvps) {
  const usedRsvpIds = new Set();
  const usedGuestIds = new Set();
  const byGuestId = new Map();
  const byRsvpId = new Map();
  const rsvpById = new Map(rsvps.map((r) => [r.id, r]));

  const link = (guest, rsvp, matchKind) => {
    usedGuestIds.add(guest.id);
    usedRsvpIds.add(rsvp.id);
    byGuestId.set(guest.id, { rsvp, matchKind });
    byRsvpId.set(rsvp.id, { guest, matchKind });
  };

  const isAutoEligible = (g) => !usedGuestIds.has(g.id) && g.matchedRsvpId !== UNLINKED_SENTINEL;

  // Priority 1: explicit matchedRsvpId
  for (const guest of guests) {
    if (usedGuestIds.has(guest.id) || !guest.matchedRsvpId || guest.matchedRsvpId === UNLINKED_SENTINEL) {
      continue;
    }
    const target = rsvpById.get(guest.matchedRsvpId);
    if (target && !usedRsvpIds.has(target.id)) {
      link(guest, target, 'explicit');
    }
  }

  // Priority 2: unique 1-to-1 phone match
  for (const guest of guests) {
    if (!isAutoEligible(guest) || !guest.phoneDigits || guest.phoneDigits.length < 8) continue;
    const rsvpCandidates = rsvps.filter(
      (r) => !usedRsvpIds.has(r.id) && phoneTailMatch(guest.phoneDigits, r.phoneDigits)
    );
    if (rsvpCandidates.length !== 1) continue;
    const guestCandidates = guests.filter(
      (g) => isAutoEligible(g) && g.phoneDigits && g.phoneDigits.length >= 8 && phoneTailMatch(g.phoneDigits, rsvpCandidates[0].phoneDigits)
    );
    if (guestCandidates.length === 1) {
      link(guest, rsvpCandidates[0], 'phone');
    }
  }

  // Priority 3: unique 1-to-1 exact normalizedName
  for (const guest of guests) {
    const gNorm = canonicalNormalizedName(guest);
    if (!isAutoEligible(guest) || !gNorm) continue;
    const rsvpCandidates = rsvps.filter(
      (r) => !usedRsvpIds.has(r.id) && canonicalNormalizedName(r) === gNorm
    );
    if (rsvpCandidates.length !== 1) continue;
    const guestCandidates = guests.filter(
      (g) => isAutoEligible(g) && canonicalNormalizedName(g) === gNorm
    );
    if (guestCandidates.length === 1) {
      link(guest, rsvpCandidates[0], 'exactName');
    }
  }

  // Priority 4: unique 1-to-1 first + last name match (suggested)
  for (const guest of guests) {
    if (!isAutoEligible(guest)) continue;
    const gKey = firstAndLastToken(canonicalNormalizedName(guest));
    if (!gKey) continue;
    const rsvpCandidates = rsvps.filter(
      (r) => !usedRsvpIds.has(r.id) && firstAndLastToken(canonicalNormalizedName(r)) === gKey
    );
    if (rsvpCandidates.length !== 1) continue;
    const guestCandidates = guests.filter(
      (g) => isAutoEligible(g) && firstAndLastToken(canonicalNormalizedName(g)) === gKey
    );
    if (guestCandidates.length === 1) {
      link(guest, rsvpCandidates[0], 'suggested');
    }
  }

  const guestRows = guests
    .map((guest) => {
      const match = byGuestId.get(guest.id) || null;
      const rsvp = match?.rsvp || null;
      const matchKind = match?.matchKind || 'none';
      const manual = guest.manualStatus || 'auto';

      let effectiveStatus = 'pending';
      if (manual === 'confirmed' || manual === 'pending' || manual === 'declined') {
        effectiveStatus = manual;
      } else if (rsvp) {
        effectiveStatus = rsvp.attending ? 'confirmed' : 'declined';
      }

      const confirmedAdults =
        effectiveStatus === 'confirmed'
          ? rsvp && rsvp.attending
            ? rsvp.adults
            : guest.expectedAdults
          : 0;
      const confirmedChildren =
        effectiveStatus === 'confirmed'
          ? rsvp && rsvp.attending
            ? rsvp.children
            : guest.expectedChildren
          : 0;

      return {
        guest,
        rsvp,
        matchKind,
        effectiveStatus,
        confirmedAdults,
        confirmedChildren,
      };
    })
    .sort((a, b) => a.guest.fullName.localeCompare(b.guest.fullName, 'pt-BR'));

  const unmatchedRsvps = rsvps
    .filter((r) => !usedRsvpIds.has(r.id))
    .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR'));

  return { guestRows, unmatchedRsvps, byGuestId, byRsvpId };
}

function statusLabel(status) {
  if (status === 'confirmed') return 'Confirmado';
  if (status === 'declined') return 'Não poderá ir';
  return 'Não confirmou';
}

function matchBadgeInfo(row) {
  if (row.guest.manualStatus && row.guest.manualStatus !== 'auto') {
    return { text: 'Status manual', cls: 'badge--manual' };
  }
  if (!row.rsvp) {
    return { text: 'Sem resposta ainda', cls: 'badge--pending' };
  }
  if (row.matchKind === 'suggested') {
    return { text: 'Vínculo sugerido', cls: 'badge--suggested' };
  }
  if (row.matchKind === 'explicit') {
    return { text: row.rsvp.source === 'painel' ? 'Lançado no painel' : 'Vínculo manual', cls: 'badge--match' };
  }
  return {
    text: row.rsvp.source === 'painel' ? 'Lançado no painel' : 'Confirmado pelo site',
    cls: 'badge--match',
  };
}

function makeEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function makeButton(label, className, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

function makeLink(label, href, className) {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.className = className;
  a.textContent = label;
  return a;
}

function updateKpisAndTabs() {
  const { guestRows, unmatchedRsvps } = state.matchResult;

  const totalList = guestRows.length;
  const expectedAdultsTotal = guestRows.reduce((sum, r) => sum + (r.guest.expectedAdults || 0), 0);
  const expectedChildrenTotal = guestRows.reduce((sum, r) => sum + (r.guest.expectedChildren || 0), 0);

  const confirmedRows = guestRows.filter((r) => r.effectiveStatus === 'confirmed');
  const confirmedListAdults = confirmedRows.reduce((sum, r) => sum + r.confirmedAdults, 0);
  const confirmedListChildren = confirmedRows.reduce((sum, r) => sum + r.confirmedChildren, 0);

  const pendingRows = guestRows.filter((r) => r.effectiveStatus === 'pending');
  const pendingPeople = pendingRows.reduce(
    (sum, r) => sum + (r.guest.expectedAdults || 0) + (r.guest.expectedChildren || 0),
    0
  );

  const declinedRows = guestRows.filter((r) => r.effectiveStatus === 'declined');

  const unmatchedAttending = unmatchedRsvps.filter((r) => r.attending);
  const unmatchedAttendingAdults = unmatchedAttending.reduce((sum, r) => sum + (r.adults || 0), 0);
  const unmatchedAttendingChildren = unmatchedAttending.reduce((sum, r) => sum + (r.children || 0), 0);
  const unmatchedAttendingPeople = unmatchedAttendingAdults + unmatchedAttendingChildren;
  const unmatchedDeclinedCount = unmatchedRsvps.length - unmatchedAttending.length;

  const totalConfirmedAdults = confirmedListAdults + unmatchedAttendingAdults;
  const totalConfirmedChildren = confirmedListChildren + unmatchedAttendingChildren;
  const totalConfirmedPeople = totalConfirmedAdults + totalConfirmedChildren;

  if (els.kpiTotalList) els.kpiTotalList.textContent = String(totalList);
  if (els.kpiTotalListMeta) {
    els.kpiTotalListMeta.textContent = `${expectedAdultsTotal} adultos · ${expectedChildrenTotal} crianças previstos`;
  }
  if (els.kpiConfirmedPeople) els.kpiConfirmedPeople.textContent = String(totalConfirmedPeople);
  if (els.kpiConfirmedMeta) {
    els.kpiConfirmedMeta.textContent =
      unmatchedAttending.length > 0
        ? `${confirmedRows.length} na lista + ${unmatchedAttending.length} fora · ${totalConfirmedAdults}a · ${totalConfirmedChildren}c`
        : `${confirmedRows.length} convites · ${totalConfirmedAdults} adultos · ${totalConfirmedChildren} crianças`;
  }
  if (els.kpiPendingCount) els.kpiPendingCount.textContent = String(pendingRows.length);
  if (els.kpiPendingMeta) {
    els.kpiPendingMeta.textContent = `${pendingPeople} pessoas previstas`;
  }
  if (els.kpiDeclinedCount) els.kpiDeclinedCount.textContent = String(declinedRows.length);
  if (els.kpiDeclinedMeta) {
    els.kpiDeclinedMeta.textContent = `${declinedRows.length} convites recusados`;
  }

  if (els.kpiUnmatchedCount) els.kpiUnmatchedCount.textContent = String(unmatchedRsvps.length);
  if (els.kpiUnmatchedMeta) {
    if (!unmatchedRsvps.length) {
      els.kpiUnmatchedMeta.textContent = 'Todas as respostas vinculadas';
    } else {
      const parts = [];
      if (unmatchedAttending.length) {
        parts.push(
          `${unmatchedAttending.length} ${unmatchedAttending.length === 1 ? 'confirma' : 'confirmam'} (${unmatchedAttendingPeople} ${unmatchedAttendingPeople === 1 ? 'pessoa' : 'pessoas'})`
        );
      }
      if (unmatchedDeclinedCount) {
        parts.push(
          `${unmatchedDeclinedCount} ${unmatchedDeclinedCount === 1 ? 'ausência' : 'ausências'}`
        );
      }
      els.kpiUnmatchedMeta.textContent = parts.join(' · ');
    }
  }

  document.querySelectorAll('[data-kpi-action]').forEach((card) => {
    const action = card.dataset.kpiAction;
    const isSelected =
      (action === 'all' && state.activeTab === 'all') ||
      (action === 'confirmed' && state.activeTab === 'confirmed') ||
      (action === 'pending' && state.activeTab === 'pending') ||
      (action === 'declined' && state.activeTab === 'declined') ||
      (action === 'unmatched' && state.activeTab === 'rsvps');
    card.classList.toggle('is-selected', isSelected);
  });

  if (els.tabCountAll) els.tabCountAll.textContent = String(totalList);
  if (els.tabCountConfirmed) els.tabCountConfirmed.textContent = String(confirmedRows.length);
  if (els.tabCountPending) els.tabCountPending.textContent = String(pendingRows.length);
  if (els.tabCountDeclined) els.tabCountDeclined.textContent = String(declinedRows.length);
  if (els.tabCountRsvps) els.tabCountRsvps.textContent = String(state.rsvps.length);

  // Dynamic group filter and suggestions
  const groups = Array.from(
    new Set(state.guests.map((g) => (g.group || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  if (els.groupFilter) {
    const prev = els.groupFilter.value;
    els.groupFilter.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'Todos os grupos';
    els.groupFilter.appendChild(allOpt);
    groups.forEach((group) => {
      const opt = document.createElement('option');
      opt.value = group;
      opt.textContent = group;
      els.groupFilter.appendChild(opt);
    });
    if (groups.includes(prev)) {
      els.groupFilter.value = prev;
    } else {
      els.groupFilter.value = '';
      state.groupFilter = '';
    }
  }

  if (els.groupSuggestions) {
    els.groupSuggestions.innerHTML = '';
    groups.forEach((group) => {
      const opt = document.createElement('option');
      opt.value = group;
      els.groupSuggestions.appendChild(opt);
    });
  }
}

function unmatchedSourceBadgeText(rsvp) {
  const origin = rsvp.source === 'painel' ? 'no painel' : 'no site';
  return rsvp.attending
    ? `Confirmou ${origin} · Fora da lista`
    : `Avisou ausência ${origin} · Fora da lista`;
}

function renderUnmatchedAlert() {
  const { unmatchedRsvps } = state.matchResult;
  if (!els.unmatchedAlert || !els.unmatchedAlertList) return;
  if (!unmatchedRsvps.length) {
    els.unmatchedAlert.hidden = true;
    els.unmatchedAlertList.innerHTML = '';
    return;
  }

  els.unmatchedAlert.hidden = false;
  els.unmatchedAlertList.innerHTML = '';

  unmatchedRsvps.forEach((rsvp) => {
    const card = makeEl('article', 'unmatched-card');
    card.appendChild(makeEl('p', 'unmatched-card__name', rsvp.fullName));

    const badgeRow = makeEl('div', 'cell-badges');
    badgeRow.appendChild(
      makeEl('span', 'badge badge--unmatched', unmatchedSourceBadgeText(rsvp))
    );
    card.appendChild(badgeRow);

    const summary = rsvp.attending
      ? `${rsvp.adults} adulto(s) · ${rsvp.children} criança(s)${rsvp.guestNames ? ` · ${rsvp.guestNames}` : ''}`
      : 'Informou que não poderá comparecer';
    card.appendChild(makeEl('p', 'unmatched-card__meta', summary));
    card.appendChild(makeEl('p', 'unmatched-card__meta', `${rsvp.phone || 'Sem tel'} · ${rsvp.email || ''}`));
    if (rsvp.message) {
      card.appendChild(makeEl('p', 'unmatched-card__meta', `“${rsvp.message}”`));
    }

    const actions = makeEl('div', 'unmatched-card__actions');
    actions.appendChild(makeButton('Vincular a convidado', 'bride-btn bride-btn--sm', () => openLinkModal(rsvp)));
    actions.appendChild(makeButton('Editar resposta', 'bride-btn bride-btn--sm', () => openManualRsvpModal(rsvp)));
    actions.appendChild(
      makeButton('Adicionar à lista', 'bride-btn bride-btn--sm bride-btn--primary', (event) =>
        addRsvpToGuestList(rsvp, event.currentTarget)
      )
    );
    actions.appendChild(
      makeButton('Excluir', 'bride-btn bride-btn--sm bride-btn--danger', (event) =>
        deleteRsvp(rsvp, event.currentTarget)
      )
    );
    card.appendChild(actions);

    els.unmatchedAlertList.appendChild(card);
  });
}

function matchesSearch(haystackParts, query) {
  if (!query) return true;
  const q = normalizePersonName(query);
  if (!q) return true;
  const qDigits = normalizePhoneDigits(query);
  return haystackParts.some((part) => {
    if (!part) return false;
    if (normalizePersonName(part).includes(q)) return true;
    if (qDigits.length >= 3 && normalizePhoneDigits(part).includes(qDigits)) return true;
    return false;
  });
}

function renderGuestRowActions(row, container) {
  const { guest, rsvp, matchKind } = row;
  const phoneForWa = rsvp?.phoneDigits || guest.phoneDigits;

  const statusSelect = document.createElement('select');
  statusSelect.className = 'bride-status-select';
  statusSelect.setAttribute('aria-label', `Alterar situação de ${guest.fullName}`);
  [
    { value: 'auto', label: 'Status: Auto' },
    { value: 'confirmed', label: 'Confirmado' },
    { value: 'pending', label: 'Pendente' },
    { value: 'declined', label: 'Não vai' },
  ].forEach((optData) => {
    const opt = document.createElement('option');
    opt.value = optData.value;
    opt.textContent = optData.label;
    statusSelect.appendChild(opt);
  });
  statusSelect.value = guest.manualStatus || 'auto';
  statusSelect.addEventListener('change', () => {
    quickUpdateGuestStatus(guest, statusSelect.value, statusSelect);
  });
  container.appendChild(statusSelect);

  if (row.effectiveStatus === 'pending' && phoneForWa && phoneForWa.length >= 10) {
    const reminder = `Olá, ${guest.fullName}! Tudo bem? Estamos organizando os últimos detalhes do casamento de Matheus & Daiara (04/09/2027, 16h30/17h no Conexão Hall) e gostaríamos muito de saber se você poderá estar conosco. Você pode confirmar rapidinho aqui: ${getConfirmUrl()}`;
    container.appendChild(makeLink('Lembrar no WhatsApp', toWaHref(phoneForWa, reminder), 'bride-btn bride-btn--sm bride-btn--wa'));
  }

  container.appendChild(makeButton('Editar', 'bride-btn bride-btn--sm', () => openGuestModal(guest)));

  if (rsvp) {
    container.appendChild(
      makeButton('Editar resposta', 'bride-btn bride-btn--sm', () => openManualRsvpModal(rsvp))
    );
    if (matchKind === 'suggested') {
      container.appendChild(
        makeButton('Confirmar vínculo', 'bride-btn bride-btn--sm bride-btn--primary', (event) =>
          confirmSuggestedLink(guest, rsvp, event.currentTarget)
        )
      );
    }
    container.appendChild(
      makeButton('Desvincular', 'bride-btn bride-btn--sm', (event) =>
        unlinkGuestRsvp(guest, event.currentTarget)
      )
    );
  } else if (state.matchResult.unmatchedRsvps.length > 0) {
    container.appendChild(
      makeButton('Vincular resposta', 'bride-btn bride-btn--sm', () => openLinkModal(null, guest))
    );
  }

  container.appendChild(
    makeButton('Excluir', 'bride-btn bride-btn--sm bride-btn--danger', (event) =>
      deleteGuest(guest, event.currentTarget)
    )
  );
}

function renderGuestsView() {
  const { guestRows } = state.matchResult;
  const filtered = guestRows.filter((row) => {
    if (state.activeTab === 'confirmed' && row.effectiveStatus !== 'confirmed') return false;
    if (state.activeTab === 'pending' && row.effectiveStatus !== 'pending') return false;
    if (state.activeTab === 'declined' && row.effectiveStatus !== 'declined') return false;
    if (state.groupFilter && (row.guest.group || '') !== state.groupFilter) return false;
    return matchesSearch(
      [
        row.guest.fullName,
        row.guest.group,
        row.guest.phone,
        row.guest.notes,
        row.rsvp?.fullName,
        row.rsvp?.guestNames,
        row.rsvp?.phone,
        row.rsvp?.email,
        row.rsvp?.message,
      ],
      state.search
    );
  });

  if (!filtered.length) {
    const empty = makeEl(
      'div',
      'bride-empty',
      state.guests.length === 0
        ? 'Sua lista oficial ainda está vazia. Clique em "Adicionar convidado" ou "Importar lista" para começar.'
        : 'Nenhum convidado encontrado com os filtros atuais.'
    );
    els.listContainer.appendChild(empty);
    return;
  }

  // Desktop Table
  const table = makeEl('table', 'bride-table');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  ['Convidado & Grupo', 'Situação', 'Previsto / Confirmado', 'Contato', 'Recado / Observações', 'Ações'].forEach(
    (label) => {
      const th = document.createElement('th');
      th.textContent = label;
      headRow.appendChild(th);
    }
  );
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  const mobileWrap = makeEl('div', 'bride-mobile-cards');

  filtered.forEach((row) => {
    const { guest, rsvp, effectiveStatus, confirmedAdults, confirmedChildren } = row;
    const mInfo = matchBadgeInfo(row);
    const displayPhone = rsvp?.phone || guest.phone || '';
    const displayDigits = rsvp?.phoneDigits || guest.phoneDigits || '';
    const waHref = toWaHref(displayDigits, '');
    const updatedText = rsvp?.updatedAt
      ? `Resp.: ${formatDateTimePtBr(rsvp.updatedAt)}`
      : `Lista: ${formatDateTimePtBr(guest.updatedAt)}`;

    // Desktop row
    const tr = document.createElement('tr');

    const tdName = document.createElement('td');
    tdName.appendChild(makeEl('div', 'cell-name', guest.fullName));
    const nameBadges = makeEl('div', 'cell-badges');
    if (guest.group) nameBadges.appendChild(makeEl('span', 'badge badge--group', guest.group));
    if (rsvp && canonicalNormalizedName(rsvp) !== canonicalNormalizedName(guest)) {
      tdName.appendChild(makeEl('div', 'cell-sub', `Respondeu como: ${rsvp.fullName}`));
    }
    tdName.appendChild(nameBadges);
    tr.appendChild(tdName);

    const tdStatus = document.createElement('td');
    const statusBadges = makeEl('div', 'cell-badges');
    statusBadges.appendChild(makeEl('span', `badge badge--${effectiveStatus}`, statusLabel(effectiveStatus)));
    statusBadges.appendChild(makeEl('span', `badge ${mInfo.cls}`, mInfo.text));
    tdStatus.appendChild(statusBadges);
    tdStatus.appendChild(makeEl('div', 'cell-sub', updatedText));
    tr.appendChild(tdStatus);

    const tdCounts = document.createElement('td');
    tdCounts.appendChild(makeEl('div', '', `Prev.: ${guest.expectedAdults}a · ${guest.expectedChildren}c`));
    if (effectiveStatus === 'confirmed') {
      tdCounts.appendChild(makeEl('div', 'cell-sub', `Conf.: ${confirmedAdults}a · ${confirmedChildren}c`));
    } else if (effectiveStatus === 'declined') {
      tdCounts.appendChild(makeEl('div', 'cell-sub', 'Não comparecerá'));
    }
    if (rsvp?.guestNames) {
      tdCounts.appendChild(makeEl('div', 'cell-sub', `Acomp.: ${rsvp.guestNames}`));
    }
    tr.appendChild(tdCounts);

    const tdContact = document.createElement('td');
    const contactBox = makeEl('div', 'cell-contact');
    if (displayPhone) {
      if (waHref) contactBox.appendChild(makeLink(displayPhone, waHref, ''));
      else contactBox.appendChild(makeEl('span', '', displayPhone));
    } else {
      contactBox.appendChild(makeEl('span', 'cell-sub', 'Sem telefone'));
    }
    if (rsvp?.email) contactBox.appendChild(makeEl('span', 'cell-sub', rsvp.email));
    tdContact.appendChild(contactBox);
    tr.appendChild(tdContact);

    const tdNotes = document.createElement('td');
    if (rsvp?.message) tdNotes.appendChild(makeEl('div', '', `“${rsvp.message}”`));
    if (guest.notes) tdNotes.appendChild(makeEl('div', 'cell-sub', `Obs.: ${guest.notes}`));
    if (!rsvp?.message && !guest.notes) tdNotes.appendChild(makeEl('span', 'cell-sub', '—'));
    tr.appendChild(tdNotes);

    const tdActions = document.createElement('td');
    const actionsBox = makeEl('div', 'cell-actions');
    renderGuestRowActions(row, actionsBox);
    tdActions.appendChild(actionsBox);
    tr.appendChild(tdActions);

    tbody.appendChild(tr);

    // Mobile card
    const card = makeEl('article', 'guest-card');
    const head = makeEl('div', 'guest-card__head');
    const titleBox = document.createElement('div');
    titleBox.appendChild(makeEl('div', 'cell-name', guest.fullName));
    if (rsvp && canonicalNormalizedName(rsvp) !== canonicalNormalizedName(guest)) {
      titleBox.appendChild(makeEl('div', 'cell-sub', `Respondeu como: ${rsvp.fullName}`));
    }
    if (guest.group) titleBox.appendChild(makeEl('span', 'badge badge--group', guest.group));
    head.appendChild(titleBox);
    head.appendChild(makeEl('span', `badge badge--${effectiveStatus}`, statusLabel(effectiveStatus)));
    card.appendChild(head);

    const badges = makeEl('div', 'cell-badges');
    badges.appendChild(makeEl('span', `badge ${mInfo.cls}`, mInfo.text));
    card.appendChild(badges);

    const grid = makeEl('div', 'guest-card__grid');
    const c1 = document.createElement('div');
    c1.appendChild(makeEl('span', 'guest-card__label', 'Previsto'));
    c1.appendChild(makeEl('span', '', `${guest.expectedAdults}a · ${guest.expectedChildren}c`));
    grid.appendChild(c1);

    const c2 = document.createElement('div');
    c2.appendChild(makeEl('span', 'guest-card__label', 'Confirmado'));
    c2.appendChild(
      makeEl(
        'span',
        '',
        effectiveStatus === 'confirmed'
          ? `${confirmedAdults}a · ${confirmedChildren}c`
          : effectiveStatus === 'declined'
            ? 'Não vai'
            : 'Pendente'
      )
    );
    grid.appendChild(c2);

    if (displayPhone || rsvp?.email) {
      const cContact = makeEl('div', 'guest-card__full cell-contact');
      cContact.appendChild(makeEl('span', 'guest-card__label', 'Contato'));
      if (displayPhone) {
        if (waHref) cContact.appendChild(makeLink(displayPhone, waHref, ''));
        else cContact.appendChild(makeEl('span', '', displayPhone));
      }
      if (rsvp?.email) cContact.appendChild(makeEl('span', 'cell-sub', rsvp.email));
      grid.appendChild(cContact);
    }

    if (rsvp?.guestNames) {
      const cComp = makeEl('div', 'guest-card__full');
      cComp.appendChild(makeEl('span', 'guest-card__label', 'Acompanhantes'));
      cComp.appendChild(makeEl('span', '', rsvp.guestNames));
      grid.appendChild(cComp);
    }

    if (rsvp?.message || guest.notes) {
      const cMsg = makeEl('div', 'guest-card__full');
      cMsg.appendChild(makeEl('span', 'guest-card__label', 'Recado / Observações'));
      if (rsvp?.message) cMsg.appendChild(makeEl('div', '', `“${rsvp.message}”`));
      if (guest.notes) cMsg.appendChild(makeEl('div', 'cell-sub', `Obs.: ${guest.notes}`));
      grid.appendChild(cMsg);
    }

    const cDate = makeEl('div', 'guest-card__full cell-sub', updatedText);
    grid.appendChild(cDate);
    card.appendChild(grid);

    const cardActions = makeEl('div', 'cell-actions');
    renderGuestRowActions(row, cardActions);
    card.appendChild(cardActions);

    mobileWrap.appendChild(card);
  });

  table.appendChild(tbody);
  els.listContainer.appendChild(table);
  els.listContainer.appendChild(mobileWrap);
}

function renderAllRsvpsView() {
  const { byRsvpId } = state.matchResult;
  const filtered = state.rsvps
    .filter((rsvp) =>
      matchesSearch(
        [rsvp.fullName, rsvp.email, rsvp.phone, rsvp.guestNames, rsvp.message],
        state.search
      )
    )
    .sort((a, b) => {
      const ta = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : 0;
      const tb = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : 0;
      return tb - ta;
    });

  if (!filtered.length) {
    els.listContainer.appendChild(
      makeEl('div', 'bride-empty', 'Nenhuma resposta recebida ainda.')
    );
    return;
  }

  const table = makeEl('table', 'bride-table');
  const thead = document.createElement('thead');
  const hr = document.createElement('tr');
  ['Nome', 'Resposta', 'Pessoas & Acompanhantes', 'Contato', 'Recado & Data', 'Vínculo / Ações'].forEach(
    (label) => {
      const th = document.createElement('th');
      th.textContent = label;
      hr.appendChild(th);
    }
  );
  thead.appendChild(hr);
  table.appendChild(thead);
  const tbody = document.createElement('tbody');
  const mobileWrap = makeEl('div', 'bride-mobile-cards');

  filtered.forEach((rsvp) => {
    const match = byRsvpId.get(rsvp.id) || null;
    const statusCls = rsvp.attending ? 'badge--confirmed' : 'badge--declined';
    const statusText = rsvp.attending ? 'Vai comparecer' : 'Não poderá ir';
    const waHref = toWaHref(rsvp.phoneDigits, '');
    const updatedStr = formatDateTimePtBr(rsvp.updatedAt);

    const buildActions = (wrap) => {
      wrap.appendChild(
        makeButton('Editar resposta', 'bride-btn bride-btn--sm', () => openManualRsvpModal(rsvp))
      );
      if (!match) {
        wrap.appendChild(makeButton('Vincular', 'bride-btn bride-btn--sm', () => openLinkModal(rsvp)));
        wrap.appendChild(
          makeButton('Adicionar à lista', 'bride-btn bride-btn--sm bride-btn--primary', (event) =>
            addRsvpToGuestList(rsvp, event.currentTarget)
          )
        );
      } else {
        if (match.matchKind === 'suggested') {
          wrap.appendChild(
            makeButton('Confirmar vínculo', 'bride-btn bride-btn--sm bride-btn--primary', (event) =>
              confirmSuggestedLink(match.guest, rsvp, event.currentTarget)
            )
          );
        }
        wrap.appendChild(
          makeButton('Desvincular', 'bride-btn bride-btn--sm', (event) =>
            unlinkGuestRsvp(match.guest, event.currentTarget)
          )
        );
      }
      wrap.appendChild(
        makeButton('Excluir', 'bride-btn bride-btn--sm bride-btn--danger', (event) =>
          deleteRsvp(rsvp, event.currentTarget)
        )
      );
    };

    const tr = document.createElement('tr');
    const td1 = document.createElement('td');
    td1.appendChild(makeEl('div', 'cell-name', rsvp.fullName));
    td1.appendChild(
      makeEl(
        'span',
        `badge ${rsvp.source === 'painel' ? 'badge--manual' : 'badge--match'}`,
        rsvp.source === 'painel' ? 'Lançado no painel' : 'Enviado pelo site'
      )
    );
    tr.appendChild(td1);

    const td2 = document.createElement('td');
    td2.appendChild(makeEl('span', `badge ${statusCls}`, statusText));
    tr.appendChild(td2);

    const td3 = document.createElement('td');
    td3.appendChild(makeEl('div', '', rsvp.attending ? `${rsvp.adults}a · ${rsvp.children}c` : '0a · 0c'));
    if (rsvp.guestNames) td3.appendChild(makeEl('div', 'cell-sub', `Acomp.: ${rsvp.guestNames}`));
    tr.appendChild(td3);

    const td4 = document.createElement('td');
    const cBox = makeEl('div', 'cell-contact');
    if (waHref) cBox.appendChild(makeLink(rsvp.phone, waHref, ''));
    else cBox.appendChild(makeEl('span', '', rsvp.phone || '—'));
    if (rsvp.email) cBox.appendChild(makeEl('span', 'cell-sub', rsvp.email));
    td4.appendChild(cBox);
    tr.appendChild(td4);

    const td5 = document.createElement('td');
    td5.appendChild(makeEl('div', '', rsvp.message ? `“${rsvp.message}”` : '—'));
    td5.appendChild(makeEl('div', 'cell-sub', updatedStr));
    tr.appendChild(td5);

    const td6 = document.createElement('td');
    if (match) {
      td6.appendChild(
        makeEl(
          'div',
          'cell-sub',
          `Vinculado a: ${match.guest.fullName}${match.matchKind === 'suggested' ? ' (sugerido)' : ''}`
        )
      );
    } else {
      td6.appendChild(makeEl('span', 'badge badge--unmatched', 'Fora da lista'));
    }
    const aBox = makeEl('div', 'cell-actions');
    aBox.style.marginTop = '0.45rem';
    buildActions(aBox);
    td6.appendChild(aBox);
    tr.appendChild(td6);
    tbody.appendChild(tr);

    // Mobile card
    const card = makeEl('article', 'guest-card');
    const head = makeEl('div', 'guest-card__head');
    head.appendChild(makeEl('div', 'cell-name', rsvp.fullName));
    head.appendChild(makeEl('span', `badge ${statusCls}`, statusText));
    card.appendChild(head);

    const bRow = makeEl('div', 'cell-badges');
    bRow.appendChild(
      makeEl(
        'span',
        `badge ${match ? 'badge--match' : 'badge--unmatched'}`,
        match ? `Vinculado: ${match.guest.fullName}` : unmatchedSourceBadgeText(rsvp)
      )
    );
    card.appendChild(bRow);

    const grid = makeEl('div', 'guest-card__grid');
    const g1 = document.createElement('div');
    g1.appendChild(makeEl('span', 'guest-card__label', 'Pessoas'));
    g1.appendChild(makeEl('span', '', rsvp.attending ? `${rsvp.adults}a · ${rsvp.children}c` : '—'));
    grid.appendChild(g1);
    const g2 = document.createElement('div');
    g2.appendChild(makeEl('span', 'guest-card__label', 'Origem'));
    g2.appendChild(makeEl('span', '', rsvp.source === 'painel' ? 'Painel' : 'Site'));
    grid.appendChild(g2);

    const gC = makeEl('div', 'guest-card__full cell-contact');
    gC.appendChild(makeEl('span', 'guest-card__label', 'Contato'));
    if (waHref) gC.appendChild(makeLink(rsvp.phone, waHref, ''));
    else gC.appendChild(makeEl('span', '', rsvp.phone || '—'));
    if (rsvp.email) gC.appendChild(makeEl('span', 'cell-sub', rsvp.email));
    grid.appendChild(gC);

    if (rsvp.guestNames) {
      const gA = makeEl('div', 'guest-card__full');
      gA.appendChild(makeEl('span', 'guest-card__label', 'Acompanhantes'));
      gA.appendChild(makeEl('span', '', rsvp.guestNames));
      grid.appendChild(gA);
    }
    if (rsvp.message) {
      const gM = makeEl('div', 'guest-card__full');
      gM.appendChild(makeEl('span', 'guest-card__label', 'Recado'));
      gM.appendChild(makeEl('span', '', `“${rsvp.message}”`));
      grid.appendChild(gM);
    }
    grid.appendChild(makeEl('div', 'guest-card__full cell-sub', updatedStr));
    card.appendChild(grid);

    const cAct = makeEl('div', 'cell-actions');
    buildActions(cAct);
    card.appendChild(cAct);
    mobileWrap.appendChild(card);
  });

  table.appendChild(tbody);
  els.listContainer.appendChild(table);
  els.listContainer.appendChild(mobileWrap);
}

function renderOrganizers() {
  if (!els.organizersSection || !els.organizersList) return;
  if (!state.isSuperAdmin) {
    els.organizersSection.hidden = true;
    return;
  }
  els.organizersSection.hidden = false;
  els.organizersList.innerHTML = '';

  // Permanent super admin entry
  const ownerRow = makeEl('div', 'org-item');
  const ownerInfo = document.createElement('div');
  ownerInfo.appendChild(makeEl('span', 'org-item__name', 'Organizador Principal'));
  ownerInfo.appendChild(makeEl('span', 'org-item__email', SUPER_ADMIN_EMAIL));
  ownerRow.appendChild(ownerInfo);
  ownerRow.appendChild(makeEl('span', 'badge badge--match', 'Acesso permanente'));
  els.organizersList.appendChild(ownerRow);

  const sorted = [...state.organizers].sort((a, b) => (a.email || '').localeCompare(b.email || ''));
  sorted.forEach((org) => {
    if (org.email === SUPER_ADMIN_EMAIL) return;
    const item = makeEl('div', 'org-item');
    const info = document.createElement('div');
    info.appendChild(makeEl('span', 'org-item__name', org.displayName || org.email));
    info.appendChild(makeEl('span', 'org-item__email', org.email));
    item.appendChild(info);
    item.appendChild(
      makeButton('Remover', 'bride-btn bride-btn--sm bride-btn--danger', (event) =>
        removeOrganizer(org, event.currentTarget)
      )
    );
    els.organizersList.appendChild(item);
  });
}

function renderAll() {
  state.matchResult = computeMatches(state.guests, state.rsvps);
  updateKpisAndTabs();
  renderUnmatchedAlert();
  if (els.listContainer) {
    els.listContainer.innerHTML = '';
    if (state.activeTab === 'rsvps') {
      renderAllRsvpsView();
    } else {
      renderGuestsView();
    }
  }
  renderOrganizers();
}

/* ==========================================================================
   Firestore Operations
   ========================================================================== */
function openGuestModal(guest = null) {
  if (!els.guestModal || !els.guestForm) return;
  els.guestForm.reset();
  if (els.guestFormErr) els.guestFormErr.textContent = '';

  if (guest) {
    els.guestModalTitle.textContent = 'Editar convidado';
    els.guestForm.elements.guestId.value = guest.id;
    els.guestForm.elements.fullName.value = guest.fullName || '';
    els.guestForm.elements.group.value = guest.group || '';
    els.guestForm.elements.phone.value = guest.phone || '';
    els.guestForm.elements.expectedAdults.value = String(guest.expectedAdults ?? 1);
    els.guestForm.elements.expectedChildren.value = String(guest.expectedChildren ?? 0);
    els.guestForm.elements.manualStatus.value = guest.manualStatus || 'auto';
    els.guestForm.elements.notes.value = guest.notes || '';
  } else {
    els.guestModalTitle.textContent = 'Adicionar convidado';
    els.guestForm.elements.guestId.value = '';
    els.guestForm.elements.expectedAdults.value = '1';
    els.guestForm.elements.expectedChildren.value = '0';
    els.guestForm.elements.manualStatus.value = 'auto';
  }
  els.guestModal.showModal();
}

async function linkGuestToRsvp(guestId, rsvpId) {
  const batch = writeBatch(db);
  const others = state.guests.filter((g) => g.id !== guestId && g.matchedRsvpId === rsvpId);
  others.forEach((other) => {
    batch.update(doc(db, 'guestList', other.id), {
      matchedRsvpId: '',
      updatedAt: serverTimestamp(),
    });
  });
  batch.update(doc(db, 'guestList', guestId), {
    matchedRsvpId: rsvpId,
    manualStatus: 'auto',
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

async function handleGuestSubmit(event) {
  event.preventDefault();
  if (!state.user || !els.guestForm) return;
  els.guestFormErr.textContent = '';

  const guestId = els.guestForm.elements.guestId.value.trim();
  const fullName = els.guestForm.elements.fullName.value.trim();
  const normalizedName = normalizePersonName(fullName);
  const group = els.guestForm.elements.group.value.trim();
  const phone = els.guestForm.elements.phone.value.trim();
  const phoneDigits = normalizePhoneDigits(phone);
  const expectedAdults = normalizeIntInput(els.guestForm.elements.expectedAdults.value);
  const expectedChildren = normalizeIntInput(els.guestForm.elements.expectedChildren.value);
  const manualStatus = els.guestForm.elements.manualStatus.value;
  const notes = els.guestForm.elements.notes.value.trim();

  if (!fullName || fullName.length > 120 || !normalizedName || normalizedName.length > 120) {
    els.guestFormErr.textContent = 'Informe o nome do convidado (até 120 caracteres).';
    return;
  }
  if (group.length > 60 || phone.length > 30 || phoneDigits.length > 20 || notes.length > 500) {
    els.guestFormErr.textContent = 'Um dos campos ultrapassou o tamanho máximo permitido.';
    return;
  }
  if (
    !Number.isInteger(expectedAdults) ||
    expectedAdults < 0 ||
    expectedAdults > 20 ||
    !Number.isInteger(expectedChildren) ||
    expectedChildren < 0 ||
    expectedChildren > 20
  ) {
    els.guestFormErr.textContent = 'Adultos e crianças previstos devem ser entre 0 e 20.';
    return;
  }

  els.guestSaveBtn.disabled = true;
  try {
    if (guestId) {
      const ref = doc(db, 'guestList', guestId);
      await updateDoc(ref, {
        fullName,
        normalizedName,
        group,
        phone,
        phoneDigits,
        expectedAdults,
        expectedChildren,
        manualStatus,
        notes,
        updatedAt: serverTimestamp(),
      });
      showToast('Convidado atualizado com sucesso.');
    } else {
      await addDoc(collection(db, 'guestList'), {
        fullName,
        normalizedName,
        group,
        phone,
        phoneDigits,
        expectedAdults,
        expectedChildren,
        manualStatus,
        matchedRsvpId: '',
        notes,
        createdByUid: state.user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Convidado adicionado à lista oficial.');
    }
    els.guestModal.close();
  } catch (err) {
    logFirestoreError(
      err,
      guestId ? OperationType.UPDATE : OperationType.CREATE,
      guestId ? `guestList/${guestId}` : 'guestList'
    );
    els.guestFormErr.textContent = 'Não foi possível salvar. Verifique sua conexão e tente novamente.';
  } finally {
    els.guestSaveBtn.disabled = false;
  }
}

async function deleteGuest(guest, triggerBtn = null) {
  if (!window.confirm(`Remover "${guest.fullName}" da lista oficial?`)) return;
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    await deleteDoc(doc(db, 'guestList', guest.id));
    showToast('Convidado removido da lista.');
  } catch (err) {
    logFirestoreError(err, OperationType.DELETE, `guestList/${guest.id}`);
    showToast('Não foi possível remover o convidado agora. Tente novamente.');
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

async function unlinkGuestRsvp(guest, triggerBtn = null) {
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    await updateDoc(doc(db, 'guestList', guest.id), {
      matchedRsvpId: UNLINKED_SENTINEL,
      updatedAt: serverTimestamp(),
    });
    showToast('Vínculo removido. Você pode vincular outro convidado manualmente quando quiser.');
  } catch (err) {
    logFirestoreError(err, OperationType.UPDATE, `guestList/${guest.id}`);
    showToast('Não foi possível remover o vínculo agora. Tente novamente.');
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

async function quickUpdateGuestStatus(guest, nextStatus, selectEl = null) {
  const allowed = ['auto', 'confirmed', 'pending', 'declined'];
  if (!allowed.includes(nextStatus)) return;
  const previous = guest.manualStatus || 'auto';
  if (nextStatus === previous) return;
  if (selectEl) selectEl.disabled = true;
  try {
    await updateDoc(doc(db, 'guestList', guest.id), {
      manualStatus: nextStatus,
      updatedAt: serverTimestamp(),
    });
    const labels = {
      auto: 'automático',
      confirmed: 'confirmado',
      pending: 'pendente',
      declined: 'não vai',
    };
    showToast(`Situação de ${guest.fullName} atualizada para ${labels[nextStatus]}.`);
  } catch (err) {
    if (selectEl) selectEl.value = previous;
    logFirestoreError(err, OperationType.UPDATE, `guestList/${guest.id}`);
    showToast('Não foi possível alterar a situação agora. Tente novamente.');
  } finally {
    if (selectEl) selectEl.disabled = false;
  }
}

async function confirmSuggestedLink(guest, rsvp, triggerBtn = null) {
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    await linkGuestToRsvp(guest.id, rsvp.id);
    showToast('Vínculo confirmado com sucesso!');
  } catch (err) {
    logFirestoreError(err, OperationType.UPDATE, `guestList/${guest.id}`);
    showToast('Não foi possível confirmar o vínculo agora. Tente novamente.');
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

async function addRsvpToGuestList(rsvp, triggerBtn = null) {
  if (!state.user) return;
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    await addDoc(collection(db, 'guestList'), {
      fullName: rsvp.fullName.slice(0, 120),
      normalizedName: (canonicalNormalizedName(rsvp) || rsvp.normalizedName || '').slice(0, 120),
      group: '',
      phone: (rsvp.phone || '').slice(0, 30),
      phoneDigits: (rsvp.phoneDigits || '').slice(0, 20),
      expectedAdults: rsvp.attending ? Math.max(0, Math.min(20, rsvp.adults || 0)) : 1,
      expectedChildren: rsvp.attending ? Math.max(0, Math.min(20, rsvp.children || 0)) : 0,
      manualStatus: 'auto',
      matchedRsvpId: rsvp.id,
      notes: '',
      createdByUid: state.user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    showToast(`${rsvp.fullName} adicionado e vinculado à lista oficial!`);
  } catch (err) {
    logFirestoreError(err, OperationType.CREATE, 'guestList');
    showToast('Não foi possível adicionar à lista agora. Tente novamente.');
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

async function deleteRsvp(rsvp, triggerBtn = null) {
  if (!window.confirm(`Excluir a resposta de "${rsvp.fullName}"?`)) return;
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    // Clear matchedRsvpId on any guest pointing to this RSVP
    const linkedGuests = state.guests.filter((g) => g.matchedRsvpId === rsvp.id);
    for (const g of linkedGuests) {
      await updateDoc(doc(db, 'guestList', g.id), {
        matchedRsvpId: '',
        updatedAt: serverTimestamp(),
      });
    }
    await deleteDoc(doc(db, 'rsvps', rsvp.id));
    showToast('Resposta excluída.');
  } catch (err) {
    logFirestoreError(err, OperationType.DELETE, `rsvps/${rsvp.id}`);
    showToast('Não foi possível excluir a resposta agora. Tente novamente.');
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

/* Import Modal */
function parseCsvLine(line, sep) {
  const cols = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"' && cur.trim().length === 0) {
      cur = '';
      inQuotes = true;
    } else if (ch === sep) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function hasUnquotedSep(line, sep) {
  let inQuotes = false;
  let atFieldStart = true;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          i += 1;
        } else {
          inQuotes = false;
        }
      }
    } else if (ch === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
    } else if (ch === sep) {
      return true;
    } else if (ch === ',' || ch === ';' || ch === '\t') {
      atFieldStart = true;
    } else if (ch !== ' ') {
      atFieldStart = false;
    }
  }
  return false;
}

function isHeaderRow(firstCol) {
  const firstLower = normalizePersonName(firstCol || '');
  return (
    firstLower === 'nome' ||
    firstLower === 'nome completo' ||
    firstLower === 'convidado' ||
    firstLower === 'name'
  );
}

function looksLikeStructuredCommaRow(line) {
  if (!hasUnquotedSep(line, ',')) return false;
  const cols = parseCsvLine(line, ',');
  if (cols.length < 2) return false;
  if (cols.length >= 4) return true;
  if (line.includes('"')) return true;
  const col1 = cols[1] || '';
  if (col1 === '' || /\d{6,}/.test(normalizePhoneDigits(col1))) return true;
  if (/^\d{1,2}$/.test(col1)) return true;
  if (cols[3] !== undefined && /^\d{1,2}$/.test(cols[3])) return true;
  return false;
}

function parseImportLines(rawText, defaultGroup, existingGuests = []) {
  const lines = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return { items: [], duplicateCount: 0 };
  }

  // Detect dominant block-level column delimiter across the pasted/uploaded block
  const firstHasTab = hasUnquotedSep(lines[0], '\t');
  const firstTabCols = firstHasTab ? parseCsvLine(lines[0], '\t') : null;
  const tabHeaderDetected = Boolean(
    firstTabCols && firstTabCols.length >= 2 && isHeaderRow(firstTabCols[0])
  );
  const tabLineCount = lines.filter((l) => hasUnquotedSep(l, '\t')).length;
  const globalTabMode =
    tabHeaderDetected || (lines.length >= 2 && tabLineCount >= Math.ceil(lines.length / 2));

  const firstHasSemi = !firstHasTab && hasUnquotedSep(lines[0], ';');
  const firstSemiCols = firstHasSemi ? parseCsvLine(lines[0], ';') : null;
  const semiHeaderDetected = Boolean(
    firstSemiCols && firstSemiCols.length >= 2 && isHeaderRow(firstSemiCols[0])
  );

  const firstHasComma = !firstHasTab && !firstHasSemi && hasUnquotedSep(lines[0], ',');
  const firstCommaCols = firstHasComma ? parseCsvLine(lines[0], ',') : null;
  const commaHeaderDetected = Boolean(
    firstCommaCols && firstCommaCols.length >= 2 && isHeaderRow(firstCommaCols[0])
  );
  const commaLines = lines.filter(
    (l) => !hasUnquotedSep(l, ';') && !hasUnquotedSep(l, '\t') && hasUnquotedSep(l, ',')
  );
  const structuredCommaLines = commaLines.filter(looksLikeStructuredCommaRow);
  const globalCommaMode =
    commaHeaderDetected ||
    (!globalTabMode &&
      !semiHeaderDetected &&
      commaLines.length >= 2 &&
      structuredCommaLines.length >= Math.ceil(commaLines.length / 2));

  const seenPool = existingGuests.map((g) => ({
    normalizedName: canonicalNormalizedName(g),
    phoneDigits: g.phoneDigits || normalizePhoneDigits(g.phone || ''),
  }));

  const isDuplicate = (candidate) =>
    seenPool.some((existing) => {
      if (!existing.normalizedName || existing.normalizedName !== candidate.normalizedName) {
        return false;
      }
      if (!existing.phoneDigits || !candidate.phoneDigits) {
        return true;
      }
      return phoneTailMatch(existing.phoneDigits, candidate.phoneDigits);
    });

  const items = [];
  let duplicateCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    let sep = null;
    if (globalTabMode && hasUnquotedSep(line, '\t')) {
      sep = '\t';
    } else if ((commaHeaderDetected || globalCommaMode) && hasUnquotedSep(line, ',')) {
      sep = ',';
    } else if (semiHeaderDetected && hasUnquotedSep(line, ';')) {
      sep = ';';
    } else if (hasUnquotedSep(line, '\t')) {
      sep = '\t';
    } else if (hasUnquotedSep(line, ';')) {
      sep = ';';
    } else if (looksLikeStructuredCommaRow(line)) {
      sep = ',';
    }

    const cols = sep ? parseCsvLine(line, sep) : parseCsvLine(line, '\0');

    if (i === 0 && isHeaderRow(cols[0])) {
      continue;
    }

    const fullName = (cols[0] || '').slice(0, 120).trim();
    const normalizedName = normalizePersonName(fullName).slice(0, 120);
    if (!fullName || !normalizedName) continue;

    const phone = (cols[1] || '').slice(0, 30).trim();
    const phoneDigits = normalizePhoneDigits(phone).slice(0, 20);
    const group = (cols[2] || defaultGroup || '').slice(0, 60).trim();
    const parsedAdults = cols[3] !== undefined && cols[3] !== '' ? normalizeIntInput(cols[3]) : 1;
    const parsedChildren = cols[4] !== undefined && cols[4] !== '' ? normalizeIntInput(cols[4]) : 0;
    const expectedAdults = Number.isInteger(parsedAdults) ? Math.max(0, Math.min(20, parsedAdults)) : 1;
    const expectedChildren = Number.isInteger(parsedChildren) ? Math.max(0, Math.min(20, parsedChildren)) : 0;

    const item = { fullName, normalizedName, phone, phoneDigits, group, expectedAdults, expectedChildren };
    if (isDuplicate(item)) {
      duplicateCount += 1;
      continue;
    }
    seenPool.push({ normalizedName, phoneDigits });
    items.push(item);
  }

  return { items, duplicateCount };
}

function updateImportPreview() {
  const { items, duplicateCount } = parseImportLines(
    els.importTextarea?.value || '',
    els.importDefaultGroup?.value || '',
    state.guests
  );
  if (els.importPreview) {
    const base =
      items.length === 1
        ? '1 convidado pronto para importar.'
        : `${items.length} convidados prontos para importar.`;
    const dupText =
      duplicateCount > 0
        ? ` (${duplicateCount} ${duplicateCount === 1 ? 'duplicado ignorado' : 'duplicados ignorados'})`
        : '';
    els.importPreview.textContent = `${base}${dupText}`;
  }
}

async function handleImportSubmit(event) {
  event.preventDefault();
  if (!state.user) return;
  els.importFormErr.textContent = '';

  const { items, duplicateCount } = parseImportLines(
    els.importTextarea.value,
    els.importDefaultGroup.value.trim(),
    state.guests
  );
  if (!items.length) {
    els.importFormErr.textContent =
      duplicateCount > 0
        ? 'Todos os convidados da lista já estão cadastrados.'
        : 'Cole ao menos um nome válido para importar.';
    return;
  }

  els.importSaveBtn.disabled = true;
  try {
    const colRef = collection(db, 'guestList');
    const chunkSize = 400;
    for (let i = 0; i < items.length; i += chunkSize) {
      const batch = writeBatch(db);
      const chunk = items.slice(i, i + chunkSize);
      chunk.forEach((item) => {
        const newRef = doc(colRef);
        batch.set(newRef, {
          ...item,
          manualStatus: 'auto',
          matchedRsvpId: '',
          notes: '',
          createdByUid: state.user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
    els.importTextarea.value = '';
    updateImportPreview();
    els.importModal.close();
    const dupNote =
      duplicateCount > 0
        ? ` (${duplicateCount} ${duplicateCount === 1 ? 'duplicado ignorado' : 'duplicados ignorados'})`
        : '';
    showToast(`${items.length} ${items.length === 1 ? 'convidado importado' : 'convidados importados'} para a lista oficial!${dupNote}`);
  } catch (err) {
    logFirestoreError(err, OperationType.WRITE, 'guestList');
    els.importFormErr.textContent = 'Não foi possível importar agora. Tente novamente.';
  } finally {
    els.importSaveBtn.disabled = false;
  }
}

/* Manual RSVP Modal */
function toggleManualAttendingFields() {
  const attending = els.manualRsvpAttending?.value !== 'no';
  if (els.manualAdultsWrap) els.manualAdultsWrap.hidden = !attending;
  if (els.manualChildrenWrap) els.manualChildrenWrap.hidden = !attending;
  if (els.manualGuestNamesWrap) els.manualGuestNamesWrap.hidden = !attending;
  if (!attending && els.manualRsvpForm) {
    els.manualRsvpForm.elements.adults.value = '0';
    els.manualRsvpForm.elements.children.value = '0';
  }
}

function openManualRsvpModal(rsvp = null) {
  if (!els.rsvpModal || !els.manualRsvpForm) return;
  els.manualRsvpForm.reset();
  if (els.manualRsvpErr) els.manualRsvpErr.textContent = '';

  const f = els.manualRsvpForm.elements;
  const isEditing = Boolean(rsvp && rsvp.id);
  const effectiveSource = isEditing ? (rsvp.source || 'painel') : 'painel';
  const contactRequired = effectiveSource === 'site';

  f.rsvpId.value = isEditing ? rsvp.id : '';
  f.rsvpSource.value = effectiveSource;

  if (els.rsvpModalTitle) {
    els.rsvpModalTitle.textContent = isEditing ? 'Editar confirmação' : 'Lançar confirmação manual';
  }
  if (els.manualLinkGuestWrap) {
    els.manualLinkGuestWrap.hidden = isEditing;
  }
  if (els.manualEmailLabel) {
    els.manualEmailLabel.textContent = contactRequired ? 'E-mail *' : 'E-mail (opcional no painel)';
  }
  if (els.manualPhoneLabel) {
    els.manualPhoneLabel.textContent = contactRequired
      ? 'Telefone / WhatsApp *'
      : 'Telefone / WhatsApp (opcional no painel)';
  }
  if (f.email) f.email.required = contactRequired;
  if (f.phone) f.phone.required = contactRequired;

  if (isEditing) {
    f.fullName.value = rsvp.fullName || '';
    f.email.value = rsvp.email || '';
    f.phone.value = rsvp.phone || '';
    f.attending.value = rsvp.attending === false ? 'no' : 'yes';
    f.adults.value = String(rsvp.attending === false ? 0 : (rsvp.adults ?? 1));
    f.children.value = String(rsvp.attending === false ? 0 : (rsvp.children ?? 0));
    f.guestNames.value = rsvp.guestNames || '';
    f.message.value = rsvp.message || '';
  } else if (els.manualRsvpGuestSelect) {
    els.manualRsvpGuestSelect.innerHTML = '';
    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = 'Não vincular agora (ou vincular automaticamente)';
    els.manualRsvpGuestSelect.appendChild(emptyOpt);
    [...state.guests]
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR'))
      .forEach((guest) => {
        const opt = document.createElement('option');
        opt.value = guest.id;
        opt.textContent = `${guest.fullName}${guest.group ? ` (${guest.group})` : ''}`;
        els.manualRsvpGuestSelect.appendChild(opt);
      });
  }

  toggleManualAttendingFields();
  els.rsvpModal.showModal();
}

async function handleManualRsvpSubmit(event) {
  event.preventDefault();
  if (!state.user || !els.manualRsvpForm) return;
  els.manualRsvpErr.textContent = '';

  const f = els.manualRsvpForm.elements;
  const rsvpId = (f.rsvpId.value || '').trim();
  const isEditing = Boolean(rsvpId);
  const rsvpSource = isEditing ? (f.rsvpSource.value || 'painel') : 'painel';
  const contactRequired = rsvpSource === 'site';
  const linkGuestId = isEditing ? '' : f.linkGuestId.value;

  const fullName = f.fullName.value.trim();
  const normalizedName = normalizePersonName(fullName);
  const email = f.email.value.trim().toLowerCase();
  const phone = f.phone.value.trim();
  const phoneDigits = normalizePhoneDigits(phone);
  const attending = f.attending.value !== 'no';
  const adults = attending ? normalizeIntInput(f.adults.value) : 0;
  const children = attending ? normalizeIntInput(f.children.value) : 0;
  const guestNames = attending ? f.guestNames.value.trim() : '';
  const message = f.message.value.trim();

  if (!fullName || fullName.length > 120 || !normalizedName || normalizedName.length > 120) {
    els.manualRsvpErr.textContent = 'Informe o nome completo (até 120 caracteres).';
    return;
  }
  if (contactRequired) {
    if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) {
      els.manualRsvpErr.textContent = 'Informe um e-mail válido.';
      return;
    }
    if (phone.length < 8 || phone.length > 30 || phoneDigits.length < 8 || phoneDigits.length > 20) {
      els.manualRsvpErr.textContent = 'Informe um telefone válido com DDD.';
      return;
    }
  } else {
    if (email && (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email))) {
      els.manualRsvpErr.textContent = 'Se informar e-mail, use um endereço válido.';
      return;
    }
    if (phone && (phone.length > 30 || phoneDigits.length < 8 || phoneDigits.length > 20)) {
      els.manualRsvpErr.textContent = 'Se informar telefone, inclua o DDD (8 a 20 dígitos).';
      return;
    }
    if (!phone && phoneDigits) {
      els.manualRsvpErr.textContent = 'Confira o telefone informado.';
      return;
    }
  }
  if (!Number.isInteger(adults) || !Number.isInteger(children) || adults < 0 || adults > 20 || children < 0 || children > 20) {
    els.manualRsvpErr.textContent = 'Quantidades devem ficar entre 0 e 20.';
    return;
  }
  if (attending && adults + children < 1) {
    els.manualRsvpErr.textContent = 'Informe ao menos uma pessoa.';
    return;
  }

  els.manualRsvpSaveBtn.disabled = true;
  try {
    if (isEditing) {
      await updateDoc(doc(db, 'rsvps', rsvpId), {
        fullName,
        normalizedName,
        email,
        phone,
        phoneDigits,
        attending,
        adults,
        children,
        guestNames: guestNames.slice(0, 400),
        message: message.slice(0, 500),
        updatedAt: serverTimestamp(),
      });
      els.rsvpModal.close();
      showToast('Confirmação atualizada com sucesso!');
    } else {
      const batch = writeBatch(db);
      const newRef = doc(collection(db, 'rsvps'));
      batch.set(newRef, {
        fullName,
        normalizedName,
        email,
        phone,
        phoneDigits,
        attending,
        adults,
        children,
        guestNames: guestNames.slice(0, 400),
        message: message.slice(0, 500),
        source: 'painel',
        submittedByUid: state.user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (linkGuestId) {
        const others = state.guests.filter((g) => g.id !== linkGuestId && g.matchedRsvpId === newRef.id);
        others.forEach((other) => {
          batch.update(doc(db, 'guestList', other.id), {
            matchedRsvpId: '',
            updatedAt: serverTimestamp(),
          });
        });
        batch.update(doc(db, 'guestList', linkGuestId), {
          matchedRsvpId: newRef.id,
          manualStatus: 'auto',
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      els.rsvpModal.close();
      showToast('Confirmação lançada com sucesso!');
    }
  } catch (err) {
    logFirestoreError(
      err,
      isEditing ? OperationType.UPDATE : OperationType.CREATE,
      isEditing ? `rsvps/${rsvpId}` : 'rsvps'
    );
    els.manualRsvpErr.textContent = 'Não foi possível salvar a confirmação.';
  } finally {
    els.manualRsvpSaveBtn.disabled = false;
  }
}

/* Link Modal */
let linkContext = { rsvp: null, guest: null };

function openLinkModal(rsvp = null, guest = null) {
  if (!els.linkModal || !els.linkTargetSelect) return;
  linkContext = { rsvp, guest };
  if (els.linkFormErr) els.linkFormErr.textContent = '';

  const labelEl = els.linkRsvpLabel;
  els.linkTargetSelect.innerHTML = '';
  let hasOptions = false;

  if (rsvp) {
    if (labelEl) labelEl.textContent = `${rsvp.fullName} (${rsvp.attending ? `${rsvp.adults}a · ${rsvp.children}c` : 'Não vai'})`;
    const candidates = [...state.guests].sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR'));
    if (candidates.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Nenhum convidado na lista oficial ainda';
      opt.disabled = true;
      opt.selected = true;
      els.linkTargetSelect.appendChild(opt);
      if (els.linkFormErr) {
        els.linkFormErr.textContent = 'Adicione um convidado à lista oficial ou use "Adicionar à lista" neste cartão.';
      }
    } else {
      hasOptions = true;
      candidates.forEach((g) => {
        const opt = document.createElement('option');
        opt.value = g.id;
        const alreadyLinked = state.matchResult.byGuestId.has(g.id);
        opt.textContent = `${g.fullName}${g.group ? ` (${g.group})` : ''}${alreadyLinked ? ' — já vinculado' : ''}`;
        els.linkTargetSelect.appendChild(opt);
      });
    }
    const fieldLabel = els.linkTargetSelect.previousElementSibling;
    if (fieldLabel) fieldLabel.textContent = 'Selecione o convidado da lista oficial';
  } else if (guest) {
    if (labelEl) labelEl.textContent = `Vincular resposta para: ${guest.fullName}`;
    if (state.matchResult.unmatchedRsvps.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Nenhuma resposta sem vínculo disponível';
      opt.disabled = true;
      opt.selected = true;
      els.linkTargetSelect.appendChild(opt);
    } else {
      hasOptions = true;
      state.matchResult.unmatchedRsvps.forEach((r) => {
        const opt = document.createElement('option');
        opt.value = r.id;
        opt.textContent = `${r.fullName} — ${r.attending ? `${r.adults}a · ${r.children}c` : 'Não vai'}`;
        els.linkTargetSelect.appendChild(opt);
      });
    }
    const fieldLabel = els.linkTargetSelect.previousElementSibling;
    if (fieldLabel) fieldLabel.textContent = 'Selecione a resposta recebida no site';
  }

  if (els.linkSaveBtn) els.linkSaveBtn.disabled = !hasOptions;
  els.linkModal.showModal();
}

async function handleLinkSubmit(event) {
  event.preventDefault();
  const selectedId = els.linkTargetSelect.value;
  if (!selectedId) {
    els.linkFormErr.textContent = 'Selecione uma opção para vincular.';
    return;
  }

  els.linkSaveBtn.disabled = true;
  try {
    const guestId = linkContext.rsvp ? selectedId : linkContext.guest?.id;
    const rsvpId = linkContext.rsvp ? linkContext.rsvp.id : selectedId;
    if (!guestId || !rsvpId) return;

    await linkGuestToRsvp(guestId, rsvpId);
    els.linkModal.close();
    showToast('Vínculo salvo com sucesso!');
  } catch (err) {
    logFirestoreError(err, OperationType.UPDATE, 'guestList');
    els.linkFormErr.textContent = 'Não foi possível vincular agora.';
  } finally {
    els.linkSaveBtn.disabled = false;
  }
}

/* Organizers Management (Super Admin only) */
async function handleAddOrganizer(event) {
  event.preventDefault();
  if (!state.isSuperAdmin || !state.user || !els.addOrganizerForm) return;
  els.organizerFormErr.textContent = '';

  const displayName = els.addOrganizerForm.elements.displayName.value.trim();
  const email = els.addOrganizerForm.elements.email.value.trim().toLowerCase();

  if (!displayName || displayName.length > 100) {
    els.organizerFormErr.textContent = 'Informe o nome ou papel (até 100 caracteres).';
    return;
  }
  if (!EMAIL_RE.test(email) || email.length > 254) {
    els.organizerFormErr.textContent = 'Informe um endereço Gmail válido.';
    return;
  }
  if (email === SUPER_ADMIN_EMAIL) {
    els.organizerFormErr.textContent = 'Este e-mail já possui acesso permanente como organizador principal.';
    return;
  }

  const submitBtn = els.addOrganizerForm.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  try {
    const orgRef = doc(db, 'organizers', email);
    const existingSnap = await getDoc(orgRef);
    if (existingSnap.exists()) {
      await updateDoc(orgRef, { displayName });
      els.addOrganizerForm.reset();
      showToast(`Nome atualizado para ${email}!`);
    } else {
      await setDoc(orgRef, {
        email,
        displayName,
        addedByUid: state.user.uid,
        createdAt: serverTimestamp(),
      });
      els.addOrganizerForm.reset();
      showToast(`Acesso autorizado para ${email}!`);
    }
  } catch (err) {
    logFirestoreError(err, OperationType.WRITE, `organizers/${email}`);
    els.organizerFormErr.textContent = 'Não foi possível autorizar este e-mail.';
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function removeOrganizer(org, triggerBtn = null) {
  if (!state.isSuperAdmin) return;
  if (!window.confirm(`Remover o acesso de "${org.email}" à Área da Noiva?`)) return;
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    await deleteDoc(doc(db, 'organizers', org.email));
    showToast(`Acesso de ${org.email} removido.`);
  } catch (err) {
    logFirestoreError(err, OperationType.DELETE, `organizers/${org.email}`);
    showToast('Não foi possível remover este acesso agora. Tente novamente.');
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

/* Export CSV (UTF-8 BOM, semicolon separated for Brazilian Excel/Sheets) */
function csvCell(value) {
  let s = String(value ?? '').replace(/[\r\n\u2028\u2029]+/g, ' ');
  const formulaRisk = /^[\s\u200B-\u200D\uFEFF]*[=+\-@\t\r\v\f]/.test(s);
  if (formulaRisk) {
    s = `'${s}`;
  }
  if (formulaRisk || /[;,"\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function exportCsv() {
  const headers = [
    'Nome',
    'Grupo',
    'Situação',
    'Vínculo',
    'Adultos Previstos',
    'Crianças Previstas',
    'Adultos Confirmados',
    'Crianças Confirmadas',
    'Acompanhantes',
    'Telefone',
    'E-mail',
    'Recado',
    'Observações',
    'Atualizado em',
  ];

  const rows = state.matchResult.guestRows.map((row) => {
    const mInfo = matchBadgeInfo(row);
    return [
      row.guest.fullName,
      row.guest.group || '',
      statusLabel(row.effectiveStatus),
      mInfo.text,
      row.guest.expectedAdults,
      row.guest.expectedChildren,
      row.confirmedAdults,
      row.confirmedChildren,
      row.rsvp?.guestNames || '',
      row.rsvp?.phone || row.guest.phone || '',
      row.rsvp?.email || '',
      row.rsvp?.message || '',
      row.guest.notes || '',
      formatDateTimePtBr(row.rsvp?.updatedAt || row.guest.updatedAt),
    ];
  });

  state.matchResult.unmatchedRsvps.forEach((rsvp) => {
    rows.push([
      rsvp.fullName,
      'Fora da lista',
      rsvp.attending ? 'Confirmado' : 'Não poderá ir',
      'Sem vínculo',
      0,
      0,
      rsvp.attending ? rsvp.adults : 0,
      rsvp.attending ? rsvp.children : 0,
      rsvp.guestNames || '',
      rsvp.phone || '',
      rsvp.email || '',
      rsvp.message || '',
      '',
      formatDateTimePtBr(rsvp.updatedAt),
    ]);
  });

  const csvContent =
    '\uFEFF' + [headers, ...rows].map((r) => r.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'lista-casamento-matheus-e-daiara.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Planilha CSV exportada com sucesso!');
}

/* Subscriptions */
function handleSnapshotError(err, path) {
  logFirestoreError(err, OperationType.LIST, path);
  if (err && typeof err === 'object' && 'code' in err && err.code === 'permission-denied') {
    clearSubscriptions();
    clearDashboardData();
    if (els.brideDeniedEmail) {
      els.brideDeniedEmail.textContent = state.user?.email || 'esta conta';
    }
    setView('denied');
    return;
  }
  showToast('Não foi possível atualizar os dados agora. Verifique sua conexão.');
}

function startSubscriptions() {
  clearSubscriptions();

  const unsubGuests = onSnapshot(
    collection(db, 'guestList'),
    (snap) => {
      state.guests = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAll();
    },
    (err) => handleSnapshotError(err, 'guestList')
  );
  state.unsubscribers.push(unsubGuests);

  const unsubRsvps = onSnapshot(
    collection(db, 'rsvps'),
    (snap) => {
      state.rsvps = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAll();
    },
    (err) => handleSnapshotError(err, 'rsvps')
  );
  state.unsubscribers.push(unsubRsvps);

  if (state.isSuperAdmin) {
    const unsubOrgs = onSnapshot(
      collection(db, 'organizers'),
      (snap) => {
        state.organizers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderOrganizers();
      },
      (err) => handleSnapshotError(err, 'organizers')
    );
    state.unsubscribers.push(unsubOrgs);
  }
}

/* Initialization & Auth Flow */
function bindEvents() {
  const loginBtnLabel = els.brideLoginBtn?.querySelector('span');
  const defaultLoginLabel = loginBtnLabel?.textContent || 'Entrar com Google';

  els.brideLoginBtn?.addEventListener('click', async () => {
    if (els.brideLoginBtn.disabled) return;
    if (els.brideAuthErr) els.brideAuthErr.textContent = '';
    if (els.brideOpenTabWrap) els.brideOpenTabWrap.hidden = true;

    els.brideLoginBtn.disabled = true;
    if (loginBtnLabel) loginBtnLabel.textContent = 'Abrindo Google...';
    try {
      const res = await signInWithGoogle();
      if (res.errorCode === 'redirecting-localhost') return;
      if (!res.user && res.errorCode) {
        if (els.brideAuthErr) els.brideAuthErr.textContent = mapAuthError(res.errorCode);
        if (els.brideOpenTab && res.standaloneUrl) els.brideOpenTab.href = res.standaloneUrl;
        if (els.brideOpenTabWrap) els.brideOpenTabWrap.hidden = false;
      }
    } finally {
      els.brideLoginBtn.disabled = false;
      if (loginBtnLabel) loginBtnLabel.textContent = defaultLoginLabel;
    }
  });

  const handleSignOut = async () => {
    clearSubscriptions();
    clearDashboardData();
    try {
      await signOut(auth);
    } catch {
      // ignore sign-out error
    }
  };

  els.brideSignOutBtn?.addEventListener('click', handleSignOut);
  els.brideDeniedSignOutBtn?.addEventListener('click', async () => {
    if (els.brideDeniedSignOutBtn.disabled) return;
    els.brideDeniedSignOutBtn.disabled = true;
    try {
      await handleSignOut();
      const res = await signInWithGoogle();
      if (res.errorCode === 'redirecting-localhost') return;
      if (!res.user && res.errorCode && res.errorCode !== 'auth/popup-closed-by-user') {
        if (els.brideAuthErr) els.brideAuthErr.textContent = mapAuthError(res.errorCode);
        if (els.brideOpenTab && res.standaloneUrl) els.brideOpenTab.href = res.standaloneUrl;
        if (els.brideOpenTabWrap) els.brideOpenTabWrap.hidden = false;
      }
    } finally {
      els.brideDeniedSignOutBtn.disabled = false;
    }
  });

  els.addGuestBtn?.addEventListener('click', () => openGuestModal(null));
  els.guestForm?.addEventListener('submit', handleGuestSubmit);

  els.importGuestsBtn?.addEventListener('click', () => {
    if (els.importFormErr) els.importFormErr.textContent = '';
    updateImportPreview();
    els.importModal?.showModal();
  });
  els.importTextarea?.addEventListener('input', updateImportPreview);
  els.importDefaultGroup?.addEventListener('input', updateImportPreview);
  els.importFileInput?.addEventListener('change', async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      let text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
      if (text.includes('\uFFFD')) {
        text = new TextDecoder('windows-1252').decode(buffer);
      }
      els.importTextarea.value = text;
      updateImportPreview();
    } catch {
      if (els.importFormErr) {
        els.importFormErr.textContent = 'Não foi possível ler o arquivo selecionado.';
      }
    } finally {
      input.value = '';
    }
  });
  els.importForm?.addEventListener('submit', handleImportSubmit);

  els.addManualRsvpBtn?.addEventListener('click', () => openManualRsvpModal(null));
  els.copyRsvpLinkBtn?.addEventListener('click', copyRsvpLink);
  els.manualRsvpAttending?.addEventListener('change', toggleManualAttendingFields);
  els.manualRsvpGuestSelect?.addEventListener('change', () => {
    const g = state.guests.find((item) => item.id === els.manualRsvpGuestSelect.value);
    if (!g || !els.manualRsvpForm) return;
    els.manualRsvpForm.elements.fullName.value = g.fullName || '';
    els.manualRsvpForm.elements.phone.value = g.phone || '';
    els.manualRsvpForm.elements.adults.value = String(g.expectedAdults ?? 1);
    els.manualRsvpForm.elements.children.value = String(g.expectedChildren ?? 0);
  });
  els.manualRsvpForm?.addEventListener('submit', handleManualRsvpSubmit);

  els.linkForm?.addEventListener('submit', handleLinkSubmit);
  els.exportCsvBtn?.addEventListener('click', exportCsv);
  els.addOrganizerForm?.addEventListener('submit', handleAddOrganizer);

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.closeModal);
      target?.close();
    });
  });

  document.querySelectorAll('.bride-modal').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  });

  const activateTab = (tabName) => {
    state.activeTab = tabName;
    document.querySelectorAll('.bride-tab').forEach((t) => {
      const active = (t.dataset.tab || 'all') === tabName;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    renderAll();
  };

  document.querySelectorAll('.bride-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      activateTab(tab.dataset.tab || 'all');
    });
  });

  document.querySelectorAll('[data-kpi-action]').forEach((card) => {
    card.addEventListener('click', () => {
      const action = card.dataset.kpiAction;
      if (action === 'unmatched') {
        if (els.unmatchedAlert && !els.unmatchedAlert.hidden) {
          els.unmatchedAlert.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          activateTab('rsvps');
          document.querySelector('.bride-controls')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
      }
      activateTab(action || 'all');
      document.querySelector('.bride-controls')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  els.searchInput?.addEventListener('input', () => {
    state.search = els.searchInput.value;
    renderAll();
  });

  els.groupFilter?.addEventListener('change', () => {
    state.groupFilter = els.groupFilter.value;
    renderAll();
  });
}

function init() {
  cacheElements();
  bindEvents();

  let authCheckId = 0;

  onAuthStateChanged(auth, async (user) => {
    const checkId = ++authCheckId;
    clearSubscriptions();
    state.user = user;
    state.isSuperAdmin = false;

    if (!user) {
      clearDashboardData();
      if (els.brideUserChip) els.brideUserChip.hidden = true;
      if (els.brideUserEmail) els.brideUserEmail.textContent = '';
      setView('auth');
      return;
    }

    if (els.brideUserChip) els.brideUserChip.hidden = false;
    if (els.brideUserEmail) els.brideUserEmail.textContent = user.email || user.displayName || '';
    setView('loading');

    const emailLower = (user.email || '').trim().toLowerCase();
    const verified = Boolean(user.emailVerified);

    if (!verified || !emailLower) {
      clearDashboardData();
      if (els.brideDeniedEmail) els.brideDeniedEmail.textContent = user.email || 'conta não verificada';
      setView('denied');
      return;
    }

    const isSuper = emailLower === SUPER_ADMIN_EMAIL;
    let allowed = isSuper;

    if (!isSuper) {
      try {
        const snap = await getDoc(doc(db, 'organizers', emailLower));
        if (checkId !== authCheckId) return;
        allowed = snap.exists();
      } catch (err) {
        if (checkId !== authCheckId) return;
        logFirestoreError(err, OperationType.GET, `organizers/${emailLower}`);
        allowed = false;
      }
    }

    if (checkId !== authCheckId) return;

    if (!allowed) {
      clearDashboardData();
      if (els.brideDeniedEmail) els.brideDeniedEmail.textContent = emailLower;
      setView('denied');
      return;
    }

    state.isSuperAdmin = isSuper;
    setView('dashboard');
    startSubscriptions();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
