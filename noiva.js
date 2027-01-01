import {
  auth,
  db,
  SUPER_ADMIN_EMAIL,
  OperationType,
  handleFirestoreError,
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
    'manualRsvpForm',
    'manualRsvpGuestSelect',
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
  const digits = normalizePhoneDigits(phoneDigits);
  if (digits.length < 10) return '';
  const withCountry = digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
  return message
    ? `https://wa.me/${withCountry}?text=${encodeURIComponent(message)}`
    : `https://wa.me/${withCountry}`;
}

function getConfirmUrl() {
  try {
    return new URL('confirmar.html', window.location.href).href;
  } catch {
    return 'confirmar.html';
  }
}

function firstAndLastToken(normalizedName) {
  const parts = String(normalizedName || '').split(' ').filter(Boolean);
  if (parts.length < 2) return null;
  return `${parts[0]}|${parts[parts.length - 1]}`;
}

function phoneTailMatch(aDigits, bDigits) {
  const a = normalizePhoneDigits(aDigits);
  const b = normalizePhoneDigits(bDigits);
  if (a.length < 8 || b.length < 8) return false;
  if (a.length >= 9 && b.length >= 9 && a.slice(-9) === b.slice(-9)) return true;
  return a.slice(-8) === b.slice(-8);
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

  // Priority 1: explicit matchedRsvpId
  for (const guest of guests) {
    if (usedGuestIds.has(guest.id) || !guest.matchedRsvpId) continue;
    const target = rsvpById.get(guest.matchedRsvpId);
    if (target && !usedRsvpIds.has(target.id)) {
      link(guest, target, 'explicit');
    }
  }

  // Priority 2: phone last 8-9 digits
  for (const guest of guests) {
    if (usedGuestIds.has(guest.id) || !guest.phoneDigits || guest.phoneDigits.length < 8) continue;
    const candidates = rsvps.filter((r) => !usedRsvpIds.has(r.id) && phoneTailMatch(guest.phoneDigits, r.phoneDigits));
    if (candidates.length === 1) {
      link(guest, candidates[0], 'phone');
    }
  }

  // Priority 3: exact normalizedName
  for (const guest of guests) {
    if (usedGuestIds.has(guest.id) || !guest.normalizedName) continue;
    const candidates = rsvps.filter((r) => !usedRsvpIds.has(r.id) && r.normalizedName === guest.normalizedName);
    if (candidates.length === 1) {
      link(guest, candidates[0], 'exactName');
    }
  }

  // Priority 4: unique first + last name match (suggested)
  for (const guest of guests) {
    if (usedGuestIds.has(guest.id)) continue;
    const gKey = firstAndLastToken(guest.normalizedName);
    if (!gKey) continue;
    const candidates = rsvps.filter((r) => !usedRsvpIds.has(r.id) && firstAndLastToken(r.normalizedName) === gKey);
    if (candidates.length === 1) {
      link(guest, candidates[0], 'suggested');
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
          ? rsvp
            ? rsvp.adults
            : guest.expectedAdults
          : 0;
      const confirmedChildren =
        effectiveStatus === 'confirmed'
          ? rsvp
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
  const confirmedAdults = confirmedRows.reduce((sum, r) => sum + r.confirmedAdults, 0);
  const confirmedChildren = confirmedRows.reduce((sum, r) => sum + r.confirmedChildren, 0);

  const pendingRows = guestRows.filter((r) => r.effectiveStatus === 'pending');
  const pendingPeople = pendingRows.reduce(
    (sum, r) => sum + (r.guest.expectedAdults || 0) + (r.guest.expectedChildren || 0),
    0
  );

  const declinedRows = guestRows.filter((r) => r.effectiveStatus === 'declined');

  if (els.kpiTotalList) els.kpiTotalList.textContent = String(totalList);
  if (els.kpiTotalListMeta) {
    els.kpiTotalListMeta.textContent = `${expectedAdultsTotal} adultos · ${expectedChildrenTotal} crianças previstos`;
  }
  if (els.kpiConfirmedPeople) els.kpiConfirmedPeople.textContent = String(confirmedAdults + confirmedChildren);
  if (els.kpiConfirmedMeta) {
    els.kpiConfirmedMeta.textContent = `${confirmedRows.length} convites · ${confirmedAdults} adultos · ${confirmedChildren} crianças`;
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
    els.kpiUnmatchedMeta.textContent = unmatchedRsvps.length
      ? 'Revisar ou vincular à lista'
      : 'Todas as respostas vinculadas';
  }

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
      makeEl(
        'span',
        'badge badge--unmatched',
        rsvp.attending ? 'Confirmou no site · Fora da lista' : 'Avisou ausência · Fora da lista'
      )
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
    actions.appendChild(
      makeButton('Adicionar à lista', 'bride-btn bride-btn--sm bride-btn--primary', () =>
        addRsvpToGuestList(rsvp)
      )
    );
    actions.appendChild(
      makeButton('Excluir', 'bride-btn bride-btn--sm bride-btn--danger', () => deleteRsvp(rsvp))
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
  const { guest, rsvp } = row;
  const phoneForWa = rsvp?.phoneDigits || guest.phoneDigits;

  if (row.effectiveStatus === 'pending' && phoneForWa && phoneForWa.length >= 10) {
    const reminder = `Olá, ${guest.fullName}! Tudo bem? Estamos organizando os últimos detalhes do casamento de Matheus & Daiara (04/09/2027, 16h30/17h no Conexão Hall) e gostaríamos muito de saber se você poderá estar conosco. Você pode confirmar rapidinho aqui: ${getConfirmUrl()}`;
    container.appendChild(makeLink('Lembrar no WhatsApp', toWaHref(phoneForWa, reminder), 'bride-btn bride-btn--sm bride-btn--wa'));
  }

  container.appendChild(makeButton('Editar', 'bride-btn bride-btn--sm', () => openGuestModal(guest)));

  if (rsvp) {
    container.appendChild(
      makeButton('Desvincular', 'bride-btn bride-btn--sm', () => unlinkGuestRsvp(guest))
    );
  } else if (state.matchResult.unmatchedRsvps.length > 0) {
    container.appendChild(
      makeButton('Vincular resposta', 'bride-btn bride-btn--sm', () => openLinkModal(null, guest))
    );
  }

  container.appendChild(
    makeButton('Excluir', 'bride-btn bride-btn--sm bride-btn--danger', () => deleteGuest(guest))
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
    if (rsvp && normalizePersonName(rsvp.fullName) !== guest.normalizedName) {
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
      if (!match) {
        wrap.appendChild(makeButton('Vincular', 'bride-btn bride-btn--sm', () => openLinkModal(rsvp)));
        wrap.appendChild(
          makeButton('Adicionar à lista', 'bride-btn bride-btn--sm bride-btn--primary', () =>
            addRsvpToGuestList(rsvp)
          )
        );
      } else {
        wrap.appendChild(
          makeButton('Desvincular', 'bride-btn bride-btn--sm', () => unlinkGuestRsvp(match.guest))
        );
      }
      wrap.appendChild(
        makeButton('Excluir', 'bride-btn bride-btn--sm bride-btn--danger', () => deleteRsvp(rsvp))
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
        match ? `Vinculado: ${match.guest.fullName}` : 'Confirmou no site · Fora da lista'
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
      makeButton('Remover', 'bride-btn bride-btn--sm bride-btn--danger', () => removeOrganizer(org))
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
  const expectedAdults = Math.round(Number(els.guestForm.elements.expectedAdults.value));
  const expectedChildren = Math.round(Number(els.guestForm.elements.expectedChildren.value));
  const manualStatus = els.guestForm.elements.manualStatus.value;
  const notes = els.guestForm.elements.notes.value.trim();

  if (!fullName || fullName.length > 120 || !normalizedName) {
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
      try {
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
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `guestList/${guestId}`);
      }
      showToast('Convidado atualizado com sucesso.');
    } else {
      try {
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
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'guestList');
      }
      showToast('Convidado adicionado à lista oficial.');
    }
    els.guestModal.close();
  } catch {
    els.guestFormErr.textContent = 'Não foi possível salvar. Verifique sua conexão e tente novamente.';
  } finally {
    els.guestSaveBtn.disabled = false;
  }
}

async function deleteGuest(guest) {
  if (!window.confirm(`Remover "${guest.fullName}" da lista oficial?`)) return;
  try {
    await deleteDoc(doc(db, 'guestList', guest.id));
    showToast('Convidado removido da lista.');
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `guestList/${guest.id}`);
  }
}

async function unlinkGuestRsvp(guest) {
  try {
    await updateDoc(doc(db, 'guestList', guest.id), {
      matchedRsvpId: '',
      updatedAt: serverTimestamp(),
    });
    showToast('Vínculo removido. Se coincidir por nome ou telefone, ajuste manualmente.');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `guestList/${guest.id}`);
  }
}

async function addRsvpToGuestList(rsvp) {
  if (!state.user) return;
  try {
    await addDoc(collection(db, 'guestList'), {
      fullName: rsvp.fullName.slice(0, 120),
      normalizedName: rsvp.normalizedName.slice(0, 120),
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
    handleFirestoreError(err, OperationType.CREATE, 'guestList');
  }
}

async function deleteRsvp(rsvp) {
  if (!window.confirm(`Excluir a resposta de "${rsvp.fullName}"?`)) return;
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
    handleFirestoreError(err, OperationType.DELETE, `rsvps/${rsvp.id}`);
  }
}

/* Import Modal */
function parseImportLines(rawText, defaultGroup) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const items = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const sep = line.includes(';') ? ';' : line.includes('\t') ? '\t' : line.includes(',') ? ',' : null;
    const cols = sep ? line.split(sep).map((c) => c.trim().replace(/^["']|["']$/g, '')) : [line];

    const firstLower = normalizePersonName(cols[0] || '');
    if (i === 0 && (firstLower === 'nome' || firstLower === 'nome completo' || firstLower === 'convidado')) {
      continue;
    }

    const fullName = (cols[0] || '').slice(0, 120).trim();
    const normalizedName = normalizePersonName(fullName).slice(0, 120);
    if (!fullName || !normalizedName) continue;

    const phone = (cols[1] || '').slice(0, 30).trim();
    const phoneDigits = normalizePhoneDigits(phone).slice(0, 20);
    const group = ((cols[2] || defaultGroup || '').slice(0, 60)).trim();
    const parsedAdults = cols[3] !== undefined && cols[3] !== '' ? Math.round(Number(cols[3])) : 1;
    const parsedChildren = cols[4] !== undefined && cols[4] !== '' ? Math.round(Number(cols[4])) : 0;
    const expectedAdults = Number.isInteger(parsedAdults) ? Math.max(0, Math.min(20, parsedAdults)) : 1;
    const expectedChildren = Number.isInteger(parsedChildren) ? Math.max(0, Math.min(20, parsedChildren)) : 0;

    items.push({ fullName, normalizedName, phone, phoneDigits, group, expectedAdults, expectedChildren });
  }
  return items;
}

function updateImportPreview() {
  const items = parseImportLines(els.importTextarea?.value || '', els.importDefaultGroup?.value || '');
  if (els.importPreview) {
    els.importPreview.textContent =
      items.length === 1
        ? '1 convidado pronto para importar.'
        : `${items.length} convidados prontos para importar.`;
  }
}

async function handleImportSubmit(event) {
  event.preventDefault();
  if (!state.user) return;
  els.importFormErr.textContent = '';

  const items = parseImportLines(els.importTextarea.value, els.importDefaultGroup.value.trim());
  if (!items.length) {
    els.importFormErr.textContent = 'Cole ao menos um nome válido para importar.';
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
    showToast(`${items.length} convidados importados para a lista oficial!`);
  } catch (err) {
    els.importFormErr.textContent = 'Não foi possível importar agora. Tente novamente.';
    handleFirestoreError(err, OperationType.WRITE, 'guestList');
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

function openManualRsvpModal() {
  if (!els.rsvpModal || !els.manualRsvpForm) return;
  els.manualRsvpForm.reset();
  if (els.manualRsvpErr) els.manualRsvpErr.textContent = '';

  if (els.manualRsvpGuestSelect) {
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
  const linkGuestId = f.linkGuestId.value;
  const fullName = f.fullName.value.trim();
  const normalizedName = normalizePersonName(fullName);
  const email = f.email.value.trim().toLowerCase();
  const phone = f.phone.value.trim();
  const phoneDigits = normalizePhoneDigits(phone);
  const attending = f.attending.value !== 'no';
  const adults = attending ? Math.round(Number(f.adults.value) || 0) : 0;
  const children = attending ? Math.round(Number(f.children.value) || 0) : 0;
  const guestNames = attending ? f.guestNames.value.trim() : '';
  const message = f.message.value.trim();

  if (!fullName || fullName.length > 120 || !normalizedName) {
    els.manualRsvpErr.textContent = 'Informe o nome completo (até 120 caracteres).';
    return;
  }
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) {
    els.manualRsvpErr.textContent = 'Informe um e-mail válido.';
    return;
  }
  if (phone.length < 8 || phone.length > 30 || phoneDigits.length < 8 || phoneDigits.length > 20) {
    els.manualRsvpErr.textContent = 'Informe um telefone válido com DDD.';
    return;
  }
  if (attending && adults + children < 1) {
    els.manualRsvpErr.textContent = 'Informe ao menos uma pessoa.';
    return;
  }
  if (adults < 0 || adults > 20 || children < 0 || children > 20) {
    els.manualRsvpErr.textContent = 'Quantidades devem ficar entre 0 e 20.';
    return;
  }

  els.manualRsvpSaveBtn.disabled = true;
  try {
    const newRef = await addDoc(collection(db, 'rsvps'), {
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
      await updateDoc(doc(db, 'guestList', linkGuestId), {
        matchedRsvpId: newRef.id,
        updatedAt: serverTimestamp(),
      });
    }

    els.rsvpModal.close();
    showToast('Confirmação lançada com sucesso!');
  } catch (err) {
    els.manualRsvpErr.textContent = 'Não foi possível salvar a confirmação.';
    handleFirestoreError(err, OperationType.CREATE, 'rsvps');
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

  if (rsvp) {
    if (labelEl) labelEl.textContent = `${rsvp.fullName} (${rsvp.attending ? `${rsvp.adults}a · ${rsvp.children}c` : 'Não vai'})`;
    const candidates = [...state.guests].sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt-BR'));
    candidates.forEach((g) => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = `${g.fullName}${g.group ? ` (${g.group})` : ''}`;
      els.linkTargetSelect.appendChild(opt);
    });
    const fieldLabel = els.linkTargetSelect.previousElementSibling;
    if (fieldLabel) fieldLabel.textContent = 'Selecione o convidado da lista oficial';
  } else if (guest) {
    if (labelEl) labelEl.textContent = `Vincular resposta para: ${guest.fullName}`;
    state.matchResult.unmatchedRsvps.forEach((r) => {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = `${r.fullName} — ${r.attending ? `${r.adults}a · ${r.children}c` : 'Não vai'}`;
      els.linkTargetSelect.appendChild(opt);
    });
    const fieldLabel = els.linkTargetSelect.previousElementSibling;
    if (fieldLabel) fieldLabel.textContent = 'Selecione a resposta recebida no site';
  }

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

    await updateDoc(doc(db, 'guestList', guestId), {
      matchedRsvpId: rsvpId,
      updatedAt: serverTimestamp(),
    });
    els.linkModal.close();
    showToast('Vínculo salvo com sucesso!');
  } catch (err) {
    els.linkFormErr.textContent = 'Não foi possível vincular agora.';
    handleFirestoreError(err, OperationType.UPDATE, 'guestList');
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
    els.organizerFormErr.textContent = 'Não foi possível autorizar este e-mail.';
    handleFirestoreError(err, OperationType.WRITE, `organizers/${email}`);
  }
}

async function removeOrganizer(org) {
  if (!state.isSuperAdmin) return;
  if (!window.confirm(`Remover o acesso de "${org.email}" à Área da Noiva?`)) return;
  try {
    await deleteDoc(doc(db, 'organizers', org.email));
    showToast(`Acesso de ${org.email} removido.`);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `organizers/${org.email}`);
  }
}

/* Export CSV (UTF-8 BOM, semicolon separated for Brazilian Excel/Sheets) */
function csvCell(value) {
  const s = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/[;"\n]/.test(s)) {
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
  URL.revokeObjectURL(url);
  showToast('Planilha CSV exportada com sucesso!');
}

/* Subscriptions */
function startSubscriptions() {
  clearSubscriptions();

  const unsubGuests = onSnapshot(
    collection(db, 'guestList'),
    (snap) => {
      state.guests = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAll();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'guestList')
  );
  state.unsubscribers.push(unsubGuests);

  const unsubRsvps = onSnapshot(
    collection(db, 'rsvps'),
    (snap) => {
      state.rsvps = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAll();
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'rsvps')
  );
  state.unsubscribers.push(unsubRsvps);

  if (state.isSuperAdmin) {
    const unsubOrgs = onSnapshot(
      collection(db, 'organizers'),
      (snap) => {
        state.organizers = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderOrganizers();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'organizers')
    );
    state.unsubscribers.push(unsubOrgs);
  }
}

/* Initialization & Auth Flow */
function bindEvents() {
  els.brideLoginBtn?.addEventListener('click', async () => {
    if (els.brideAuthErr) els.brideAuthErr.textContent = '';
    if (els.brideOpenTabWrap) els.brideOpenTabWrap.hidden = true;

    const res = await signInWithGoogle();
    if (res.errorCode === 'redirecting-localhost') return;
    if (!res.user && res.errorCode) {
      if (els.brideAuthErr) els.brideAuthErr.textContent = mapAuthError(res.errorCode);
      if (els.brideOpenTab && res.standaloneUrl) els.brideOpenTab.href = res.standaloneUrl;
      if (els.brideOpenTabWrap) els.brideOpenTabWrap.hidden = false;
    }
  });

  const handleSignOut = async () => {
    clearSubscriptions();
    state.guests = [];
    state.rsvps = [];
    state.organizers = [];
    try {
      await signOut(auth);
    } catch {
      // ignore sign-out error
    }
  };

  els.brideSignOutBtn?.addEventListener('click', handleSignOut);
  els.brideDeniedSignOutBtn?.addEventListener('click', handleSignOut);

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
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    els.importTextarea.value = text;
    updateImportPreview();
  });
  els.importForm?.addEventListener('submit', handleImportSubmit);

  els.addManualRsvpBtn?.addEventListener('click', openManualRsvpModal);
  els.manualRsvpAttending?.addEventListener('change', toggleManualAttendingFields);
  els.manualRsvpGuestSelect?.addEventListener('change', () => {
    const g = state.guests.find((item) => item.id === els.manualRsvpGuestSelect.value);
    if (!g || !els.manualRsvpForm) return;
    if (!els.manualRsvpForm.elements.fullName.value.trim()) {
      els.manualRsvpForm.elements.fullName.value = g.fullName;
    }
    if (!els.manualRsvpForm.elements.phone.value.trim() && g.phone) {
      els.manualRsvpForm.elements.phone.value = g.phone;
    }
    els.manualRsvpForm.elements.adults.value = String(g.expectedAdults || 1);
    els.manualRsvpForm.elements.children.value = String(g.expectedChildren || 0);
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

  document.querySelectorAll('.bride-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      state.activeTab = tab.dataset.tab || 'all';
      document.querySelectorAll('.bride-tab').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderAll();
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

  onAuthStateChanged(auth, async (user) => {
    clearSubscriptions();
    state.user = user;
    state.isSuperAdmin = false;

    if (!user) {
      if (els.brideUserChip) els.brideUserChip.hidden = true;
      setView('auth');
      return;
    }

    if (els.brideUserChip) els.brideUserChip.hidden = false;
    if (els.brideUserEmail) els.brideUserEmail.textContent = user.email || user.displayName || '';
    setView('loading');

    const emailLower = (user.email || '').trim().toLowerCase();
    const verified = Boolean(user.emailVerified);

    if (!verified || !emailLower) {
      if (els.brideDeniedEmail) els.brideDeniedEmail.textContent = user.email || 'conta não verificada';
      setView('denied');
      return;
    }

    const isSuper = emailLower === SUPER_ADMIN_EMAIL;
    let allowed = isSuper;

    if (!isSuper) {
      try {
        const snap = await getDoc(doc(db, 'organizers', emailLower));
        allowed = snap.exists();
      } catch (err) {
        console.warn('Erro ao verificar autorização:', err);
        allowed = false;
      }
    }

    if (!allowed) {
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
