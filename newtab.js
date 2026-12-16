import {
  BUILTIN_BG_PRESETS,
  backupListsToBookmarks,
  createId,
  deriveTitleFromUrl,
  fetchPageTitle,
  getFaviconCandidates,
  hasDuplicateUrl,
  isChromeDefaultFavicon,
  isFreshInstallState,
  loadCustomBackgroundImage,
  loadState,
  normalizeUrl,
  readListsFromBookmarks,
  saveCustomBackgroundImage,
  saveState,
  subscribeStateChanges,
} from './storage.js';

const bgLayer = document.getElementById('bg-layer');
const clockWidget = document.getElementById('clock-widget');
const boardEl = document.getElementById('board');
const emptyHintEl = document.getElementById('empty-hint');
const chromeCustomizeBtn = document.getElementById('chrome-customize-btn');
const bgBtn = document.getElementById('bg-btn');
const bgModal = document.getElementById('bg-modal');
const bgModalClose = document.getElementById('bg-modal-close');
const settingsBtn = document.getElementById('settings-btn');
const settingsModal = document.getElementById('settings-modal');
const settingsClose = document.getElementById('settings-close');
const columnSelect = document.getElementById('column-select');
const cardStyleSelect = document.getElementById('card-style-select');
const clockEnabledToggle = document.getElementById('clock-enabled-toggle');
const clockEnabledLabel = document.getElementById('clock-enabled-label');
const clockStyleSelect = document.getElementById('clock-style-select');
const clockOptionsRow = document.getElementById('clock-options-row');
const clockFormatSelect = document.getElementById('clock-format-select');
const clockDateToggle = document.getElementById('clock-date-toggle');
const bgPresetSelect = document.getElementById('bg-preset-select');
const bgUrlInput = document.getElementById('bg-url-input');
const bgUrlApply = document.getElementById('bg-url-apply');
const bgUploadBtn = document.getElementById('bg-upload-btn');
const bgUploadInput = document.getElementById('bg-upload-input');
const exportBtn = document.getElementById('export-btn');
const importBtn = document.getElementById('import-btn');
const backupBookmarksBtn = document.getElementById('backup-bookmarks-btn');
const restoreBookmarksBtn = document.getElementById('restore-bookmarks-btn');
const importFileInput = document.getElementById('import-file');
const toastEl = document.getElementById('toast');

const recoverModal = document.getElementById('recover-modal');
const recoverModalDesc = document.getElementById('recover-modal-desc');
const recoverModalClose = document.getElementById('recover-modal-close');
const recoverModalDecline = document.getElementById('recover-modal-decline');
const recoverModalAccept = document.getElementById('recover-modal-accept');

let pendingRecoveredLists = null;
let lastActiveClockStyle = 'ambient-sky';

const linkModal = document.getElementById('link-modal');
const linkModalForm = document.getElementById('link-modal-form');
const linkModalTitle = document.getElementById('link-modal-title');
const linkModalBadge = document.getElementById('link-modal-badge');
const linkModalClose = document.getElementById('link-modal-close');
const linkUrlInput = document.getElementById('link-url-input');
const linkTitleInput = document.getElementById('link-title-input');
const linkPreviewIcon = document.getElementById('link-preview-icon');
const linkModalError = document.getElementById('link-modal-error');
const linkModalHint = document.getElementById('link-modal-hint');
const linkModalCancel = document.getElementById('link-modal-cancel');
const linkModalSubmit = document.getElementById('link-modal-submit');

const confirmModal = document.getElementById('confirm-modal');
const confirmModalTitle = document.getElementById('confirm-modal-title');
const confirmModalDesc = document.getElementById('confirm-modal-desc');
const confirmModalClose = document.getElementById('confirm-modal-close');
const confirmModalCancel = document.getElementById('confirm-modal-cancel');
const confirmModalDelete = document.getElementById('confirm-modal-delete');

let pendingDeleteListId = null;

const GLOBE_ICON_SVG =
  '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>';

let appState = { columnCount: 'auto', lists: [] };
let activeCreatingColumn = null;
let editingHeadingListId = null;
let linkModalState = null; // { mode: 'add' | 'edit', listId, linkId? }
let badgeTimer = null;
let isTitleAutoFilled = false;
let titleFetchTimer = null;
let titleFetchRequestSeq = 0;
let dragPayload = null;
let undoSnapshot = null;
let toastTimer = null;

function getEffectiveColumnCount() {
  if (appState.columnCount === 4 || appState.columnCount === 5) {
    return appState.columnCount;
  }
  const w = window.innerWidth;
  if (w >= 1280) return 5;
  if (w >= 920) return 4;
  if (w >= 660) return 3;
  return 2;
}

function getColumnLists(colIndex, totalCols) {
  return appState.lists
    .filter((list) => {
      const targetCol = list.column >= totalCols ? totalCols - 1 : list.column;
      return targetCol === colIndex;
    })
    .sort((a, b) => a.order - b.order);
}

function normalizeColumnOrders() {
  const cols = getEffectiveColumnCount();
  for (let c = 0; c < cols; c += 1) {
    const colLists = getColumnLists(c, cols);
    colLists.forEach((list, idx) => {
      list.column = c;
      list.order = idx;
    });
  }
}

async function commitState(nextState = appState) {
  appState = await saveState(nextState);
  render();
}

function showToast(message, previousState = null) {
  clearTimeout(toastTimer);
  undoSnapshot = previousState;
  toastEl.innerHTML = '';

  const textSpan = document.createElement('span');
  textSpan.textContent = message;
  toastEl.appendChild(textSpan);

  if (previousState) {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toast-undo';
    undoBtn.textContent = 'Undo';
    undoBtn.addEventListener('click', async () => {
      if (undoSnapshot) {
        const restore = undoSnapshot;
        undoSnapshot = null;
        toastEl.hidden = true;
        document.body.classList.remove('has-toast');
        await commitState(restore);
      }
    });
    toastEl.appendChild(undoBtn);
  }

  toastEl.hidden = false;
  document.body.classList.add('has-toast');
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
    document.body.classList.remove('has-toast');
    undoSnapshot = null;
  }, 5000);
}

function createFaviconImage(pageUrl, className, onAllFailed) {
  const candidates = getFaviconCandidates(pageUrl);
  if (candidates.length === 0) {
    onAllFailed();
    return null;
  }

  let idx = 0;
  const img = document.createElement('img');
  if (className) img.className = className;
  img.alt = '';
  img.loading = 'lazy';

  const tryNext = () => {
    idx += 1;
    if (idx < candidates.length) {
      img.src = candidates[idx];
    } else {
      onAllFailed();
    }
  };

  img.addEventListener('error', tryNext);
  img.addEventListener('load', async () => {
    const currentSrc = candidates[idx] || '';

    // Reject Chrome's generic gray globe from _favicon/ so public fallbacks load
    if (currentSrc.includes('/_favicon/')) {
      if (await isChromeDefaultFavicon(img)) {
        tryNext();
      }
      return;
    }

    // Google S2 returns a tiny 16x16 generic globe when sz=64 is unavailable
    if (
      currentSrc.includes('google.com/s2/favicons') &&
      img.naturalWidth > 0 &&
      img.naturalWidth <= 16
    ) {
      tryNext();
    }
  });

  img.src = candidates[0];
  return img;
}

function buildFaviconElement(link) {
  const wrap = document.createElement('span');
  wrap.className = 'favicon-wrap';

  const fallbackLetter = (link.title || deriveTitleFromUrl(link.url)).charAt(0) || '?';
  const showBadge = () => {
    wrap.innerHTML = '';
    const badge = document.createElement('span');
    badge.className = 'favicon-fallback';
    badge.textContent = fallbackLetter;
    wrap.appendChild(badge);
  };

  const img = createFaviconImage(link.url, 'favicon-img', showBadge);
  if (img) {
    wrap.appendChild(img);
  }
  return wrap;
}

function updateUrlPreviewIcon(rawUrl) {
  const safeUrl = normalizeUrl(rawUrl);
  if (!safeUrl) {
    linkPreviewIcon.innerHTML = GLOBE_ICON_SVG;
    return;
  }

  const showGlobe = () => {
    linkPreviewIcon.innerHTML = GLOBE_ICON_SVG;
  };

  const img = createFaviconImage(safeUrl, '', showGlobe);
  if (img) {
    linkPreviewIcon.innerHTML = '';
    linkPreviewIcon.appendChild(img);
  }
}

const DEFAULT_TITLE_PLACEHOLDER = 'Auto-fetched from website if left blank';

function scheduleModalTitleFetch(rawUrl) {
  clearTimeout(titleFetchTimer);
  const safeUrl = normalizeUrl(rawUrl);
  if (!safeUrl) {
    linkTitleInput.placeholder = DEFAULT_TITLE_PLACEHOLDER;
    if (isTitleAutoFilled) {
      linkTitleInput.value = '';
      isTitleAutoFilled = false;
    }
    return;
  }

  // Avoid firing requests for partial single-word inputs like "h" or "http"
  const host = new URL(safeUrl).hostname;
  if (!host.includes('.') && host !== 'localhost') return;

  if (linkTitleInput.value.trim() && !isTitleAutoFilled) return;

  titleFetchTimer = setTimeout(async () => {
    const seq = ++titleFetchRequestSeq;
    linkTitleInput.placeholder = 'Fetching page title...';
    const fetchedTitle = await fetchPageTitle(safeUrl);

    if (linkModal.hidden || seq !== titleFetchRequestSeq) return;
    linkTitleInput.placeholder = DEFAULT_TITLE_PLACEHOLDER;

    const currentUrl = normalizeUrl(linkUrlInput.value);
    if (currentUrl !== safeUrl) return;
    if (linkTitleInput.value.trim() && !isTitleAutoFilled) return;

    if (fetchedTitle) {
      linkTitleInput.value = fetchedTitle;
      isTitleAutoFilled = true;
    }
  }, 350);
}

async function resolveAndPersistTitle(listId, linkId, url, expectedFallback) {
  const fetchedTitle = await fetchPageTitle(url);
  if (!fetchedTitle || fetchedTitle === expectedFallback) return;

  const list = appState.lists.find((l) => l.id === listId);
  const link = list?.links.find((item) => item.id === linkId);
  if (!link || link.url !== url || link.title !== expectedFallback) return;

  link.title = fetchedTitle;
  await commitState();
}

function openLinkModal({ mode, listId, linkId = null }) {
  const list = appState.lists.find((l) => l.id === listId);
  if (!list) return;

  const existingLink =
    mode === 'edit' ? list.links.find((item) => item.id === linkId) : null;
  if (mode === 'edit' && !existingLink) return;

  clearTimeout(titleFetchTimer);
  titleFetchRequestSeq += 1;
  isTitleAutoFilled = false;
  linkTitleInput.placeholder = DEFAULT_TITLE_PLACEHOLDER;

  linkModalState = { mode, listId, linkId };
  linkModalError.hidden = true;
  linkModalBadge.hidden = true;
  clearTimeout(badgeTimer);

  if (mode === 'edit') {
    linkModalTitle.textContent = `Edit link in ${list.heading}`;
    linkUrlInput.value = existingLink.url;
    linkTitleInput.value = existingLink.title;
    linkModalHint.textContent = 'Enter to save · Esc to cancel';
    linkModalCancel.textContent = 'Cancel';
    linkModalSubmit.textContent = 'Save changes';
  } else {
    linkModalTitle.textContent = `Add link to ${list.heading}`;
    linkUrlInput.value = '';
    linkTitleInput.value = '';
    linkModalHint.textContent = 'Enter to add · Esc to cancel';
    linkModalCancel.textContent = 'Cancel';
    linkModalSubmit.textContent = 'Add link';
  }

  updateUrlPreviewIcon(linkUrlInput.value);
  linkModal.hidden = false;

  queueMicrotask(() => {
    linkUrlInput.focus();
    if (mode === 'edit') {
      linkUrlInput.select();
    }
  });
}

function closeLinkModal() {
  clearTimeout(titleFetchTimer);
  titleFetchRequestSeq += 1;
  isTitleAutoFilled = false;
  linkTitleInput.placeholder = DEFAULT_TITLE_PLACEHOLDER;
  linkModal.hidden = true;
  linkModalState = null;
  linkModalError.hidden = true;
  linkModalBadge.hidden = true;
  clearTimeout(badgeTimer);
}

function openConfirmDeleteModal(list) {
  pendingDeleteListId = list.id;
  confirmModalTitle.textContent = `Delete "${list.heading}"?`;
  const count = list.links.length;
  confirmModalDesc.textContent =
    count === 0
      ? 'This empty heading will be removed.'
      : `This will remove "${list.heading}" and its ${count} saved ${count === 1 ? 'link' : 'links'}.`;
  confirmModal.hidden = false;
  queueMicrotask(() => confirmModalCancel.focus());
}

function closeConfirmModal() {
  confirmModal.hidden = true;
  pendingDeleteListId = null;
}

function createLinkRow(list, link) {
  const key = `${list.id}:${link.id}`;
  const row = document.createElement('div');
  row.className = 'link-row';
  row.draggable = true;
  row.dataset.listId = list.id;
  row.dataset.linkId = link.id;

  row.addEventListener('dragstart', (e) => {
    e.stopPropagation();
    dragPayload = { type: 'link', listId: list.id, linkId: link.id };
    row.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', key);
  });

  row.addEventListener('dragend', () => {
    row.classList.remove('is-dragging');
    clearDragIndicators();
    dragPayload = null;
  });

  row.addEventListener('dragover', (e) => {
    if (!dragPayload || dragPayload.type !== 'link') return;
    if (dragPayload.linkId === link.id && dragPayload.listId === list.id) return;
    e.preventDefault();
    e.stopPropagation();
    clearDragIndicators();
    const rect = row.getBoundingClientRect();
    const isTopHalf = e.clientY < rect.top + rect.height / 2;
    row.classList.add(isTopHalf ? 'drag-over-before' : 'drag-over-after');
  });

  row.addEventListener('drop', async (e) => {
    if (!dragPayload || dragPayload.type !== 'link') return;
    e.preventDefault();
    e.stopPropagation();
    const rect = row.getBoundingClientRect();
    const insertBefore = e.clientY < rect.top + rect.height / 2;
    clearDragIndicators();
    await moveLink(dragPayload.listId, dragPayload.linkId, list.id, link.id, insertBefore);
  });

  const anchor = document.createElement('a');
  anchor.className = 'link-anchor';
  anchor.href = link.url;
  anchor.title = `${link.title}\n${link.url}`;
  anchor.appendChild(buildFaviconElement(link));

  const titleSpan = document.createElement('span');
  titleSpan.className = 'link-title';
  titleSpan.textContent = link.title;
  anchor.appendChild(titleSpan);

  const actions = document.createElement('div');
  actions.className = 'link-actions';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'icon-btn';
  editBtn.title = 'Edit link';
  editBtn.setAttribute('aria-label', `Edit ${link.title}`);
  editBtn.textContent = '✎';
  editBtn.addEventListener('click', () => {
    openLinkModal({ mode: 'edit', listId: list.id, linkId: link.id });
  });

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'icon-btn is-danger';
  deleteBtn.title = 'Remove link';
  deleteBtn.setAttribute('aria-label', `Remove ${link.title}`);
  deleteBtn.textContent = '×';
  deleteBtn.addEventListener('click', async () => {
    const snapshot = structuredClone(appState);
    const targetList = appState.lists.find((l) => l.id === list.id);
    if (!targetList) return;
    targetList.links = targetList.links.filter((item) => item.id !== link.id);
    await commitState();
    showToast(`Removed "${link.title}"`, snapshot);
  });

  actions.append(editBtn, deleteBtn);
  row.append(anchor, actions);
  return row;
}

function createListBlock(list) {
  const section = document.createElement('section');
  section.className = 'list-block';
  section.dataset.listId = list.id;

  section.addEventListener('dragover', (e) => {
    if (!dragPayload) return;
    if (dragPayload.type === 'link' && dragPayload.listId !== list.id) {
      e.preventDefault();
      clearDragIndicators();
      section.classList.add('drag-over-list');
    } else if (dragPayload.type === 'list' && dragPayload.listId !== list.id) {
      e.preventDefault();
      clearDragIndicators();
      section.classList.add('drag-over-list');
    }
  });

  section.addEventListener('drop', async (e) => {
    if (!dragPayload) return;
    e.preventDefault();
    e.stopPropagation();
    clearDragIndicators();

    if (dragPayload.type === 'link' && dragPayload.listId !== list.id) {
      await moveLink(dragPayload.listId, dragPayload.linkId, list.id, null, false);
    } else if (dragPayload.type === 'list' && dragPayload.listId !== list.id) {
      await moveListToTarget(dragPayload.listId, list.column, list.id);
    }
  });

  // Header
  const header = document.createElement('div');
  header.className = 'list-header';
  header.draggable = editingHeadingListId !== list.id;

  header.addEventListener('dragstart', (e) => {
    if (editingHeadingListId === list.id) {
      e.preventDefault();
      return;
    }
    dragPayload = { type: 'list', listId: list.id };
    section.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', list.id);
  });

  header.addEventListener('dragend', () => {
    section.classList.remove('is-dragging');
    clearDragIndicators();
    dragPayload = null;
  });

  if (editingHeadingListId === list.id) {
    const input = document.createElement('input');
    input.className = 'heading-edit-input';
    input.type = 'text';
    input.value = list.heading;
    input.maxLength = 60;

    const saveHeading = async () => {
      const nextName = input.value.trim();
      editingHeadingListId = null;
      if (nextName && nextName !== list.heading) {
        list.heading = nextName;
        await commitState();
      } else {
        render();
      }
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveHeading();
      } else if (e.key === 'Escape') {
        editingHeadingListId = null;
        render();
      }
    });
    input.addEventListener('blur', saveHeading);

    header.appendChild(input);
    queueMicrotask(() => {
      input.focus();
      input.select();
    });
  } else {
    const h2 = document.createElement('h2');
    h2.className = 'list-heading';
    h2.textContent = list.heading;
    h2.addEventListener('dblclick', () => {
      editingHeadingListId = list.id;
      render();
    });

    const actions = document.createElement('div');
    actions.className = 'list-actions';

    if (list.links.length > 0) {
      const openAllBtn = document.createElement('button');
      openAllBtn.type = 'button';
      openAllBtn.className = 'icon-btn';
      openAllBtn.title = 'Open all links in new tabs';
      openAllBtn.setAttribute('aria-label', `Open all links in ${list.heading}`);
      openAllBtn.textContent = '↗';
      openAllBtn.addEventListener('click', () => {
        list.links.forEach((link) => {
          window.open(link.url, '_blank', 'noopener,noreferrer');
        });
      });
      actions.appendChild(openAllBtn);
    }

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'icon-btn';
    renameBtn.title = 'Rename heading';
    renameBtn.setAttribute('aria-label', `Rename ${list.heading}`);
    renameBtn.textContent = '✎';
    renameBtn.addEventListener('click', () => {
      editingHeadingListId = list.id;
      render();
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'icon-btn is-danger';
    deleteBtn.title = 'Delete list';
    deleteBtn.setAttribute('aria-label', `Delete ${list.heading}`);
    deleteBtn.textContent = '×';
    deleteBtn.addEventListener('click', () => {
      openConfirmDeleteModal(list);
    });

    actions.append(renameBtn, deleteBtn);
    header.append(h2, actions);
  }

  section.appendChild(header);

  // Links stack
  const linksStack = document.createElement('div');
  linksStack.className = 'links-stack';
  list.links.forEach((link) => {
    linksStack.appendChild(createLinkRow(list, link));
  });
  section.appendChild(linksStack);

  // '+ Add link' trigger opening the floating link modal
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'add-link-btn';
  addBtn.textContent = '+ Add link';
  addBtn.addEventListener('click', () => {
    activeCreatingColumn = null;
    openLinkModal({ mode: 'add', listId: list.id });
  });
  section.appendChild(addBtn);

  return section;
}

function createAddListZone(colIndex) {
  const zone = document.createElement('div');
  zone.className = 'add-list-zone';

  zone.addEventListener('dragover', (e) => {
    if (!dragPayload || dragPayload.type !== 'list') return;
    e.preventDefault();
    clearDragIndicators();
    zone.classList.add('is-creating');
  });

  zone.addEventListener('dragleave', () => {
    if (activeCreatingColumn !== colIndex) {
      zone.classList.remove('is-creating');
    }
  });

  zone.addEventListener('drop', async (e) => {
    if (!dragPayload || dragPayload.type !== 'list') return;
    e.preventDefault();
    clearDragIndicators();
    await moveListToTarget(dragPayload.listId, colIndex, null);
  });

  if (activeCreatingColumn === colIndex) {
    zone.classList.add('is-creating');

    const form = document.createElement('form');
    form.className = 'heading-inline-form';

    const row = document.createElement('div');
    row.className = 'heading-inline-row';

    const headingInput = document.createElement('input');
    headingInput.className = 'heading-inline-input';
    headingInput.type = 'text';
    headingInput.placeholder = 'Heading...';
    headingInput.maxLength = 60;

    const actions = document.createElement('div');
    actions.className = 'heading-inline-actions';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'submit';
    confirmBtn.className = 'icon-btn is-confirm';
    confirmBtn.title = 'Create heading';
    confirmBtn.setAttribute('aria-label', 'Create heading');
    confirmBtn.textContent = '✓';
    confirmBtn.addEventListener('mousedown', (e) => e.preventDefault());

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'icon-btn';
    cancelBtn.title = 'Cancel';
    cancelBtn.setAttribute('aria-label', 'Cancel creating heading');
    cancelBtn.textContent = '×';
    cancelBtn.addEventListener('mousedown', (e) => e.preventDefault());
    cancelBtn.addEventListener('click', () => {
      activeCreatingColumn = null;
      render();
    });

    actions.append(confirmBtn, cancelBtn);
    row.append(headingInput, actions);

    const hint = document.createElement('p');
    hint.className = 'heading-inline-hint';
    hint.textContent = 'Enter to save · Esc to cancel';

    form.append(row, hint);

    headingInput.addEventListener('blur', (e) => {
      if (e.relatedTarget && form.contains(e.relatedTarget)) return;
      setTimeout(() => {
        if (
          activeCreatingColumn === colIndex &&
          !headingInput.value.trim()
        ) {
          activeCreatingColumn = null;
          render();
        }
      }, 0);
    });

    form.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        activeCreatingColumn = null;
        render();
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const heading = headingInput.value.trim();
      if (!heading) {
        headingInput.focus();
        return;
      }

      const newListId = createId('list');
      const cols = getEffectiveColumnCount();
      const colLists = getColumnLists(colIndex, cols);
      appState.lists.push({
        id: newListId,
        column: colIndex,
        order: colLists.length,
        heading,
        links: [],
      });

      activeCreatingColumn = null;
      await commitState();
    });

    zone.appendChild(form);
    queueMicrotask(() => headingInput.focus());
    return zone;
  }

  const slotBtn = document.createElement('button');
  slotBtn.type = 'button';
  slotBtn.className = 'add-list-slot';
  slotBtn.setAttribute('aria-label', `Create new list in column ${colIndex + 1}`);
  slotBtn.innerHTML =
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';

  slotBtn.addEventListener('click', () => {
    activeCreatingColumn = colIndex;
    editingHeadingListId = null;
    closeLinkModal();
    render();
  });

  zone.appendChild(slotBtn);
  return zone;
}

function clearDragIndicators() {
  document
    .querySelectorAll('.drag-over-before, .drag-over-after, .drag-over-list')
    .forEach((el) => {
      el.classList.remove('drag-over-before', 'drag-over-after', 'drag-over-list');
    });
}

async function moveLink(fromListId, linkId, toListId, targetLinkId, insertBefore) {
  const fromList = appState.lists.find((l) => l.id === fromListId);
  const toList = appState.lists.find((l) => l.id === toListId);
  if (!fromList || !toList) return;

  const sourceIdx = fromList.links.findIndex((item) => item.id === linkId);
  if (sourceIdx === -1) return;

  if (
    fromListId !== toListId &&
    hasDuplicateUrl(toList.links, fromList.links[sourceIdx].url)
  ) {
    showToast(`Already in "${toList.heading}"`);
    return;
  }

  const [moved] = fromList.links.splice(sourceIdx, 1);

  if (!targetLinkId) {
    toList.links.push(moved);
  } else {
    let targetIdx = toList.links.findIndex((item) => item.id === targetLinkId);
    if (targetIdx === -1) {
      toList.links.push(moved);
    } else {
      if (!insertBefore) targetIdx += 1;
      toList.links.splice(targetIdx, 0, moved);
    }
  }

  await commitState();
}

async function moveListToTarget(listId, targetColumn, targetListId) {
  const moving = appState.lists.find((l) => l.id === listId);
  if (!moving) return;

  const cols = getEffectiveColumnCount();
  moving.column = targetColumn >= cols ? cols - 1 : targetColumn;

  const destLists = getColumnLists(moving.column, cols).filter((l) => l.id !== listId);
  if (targetListId) {
    const idx = destLists.findIndex((l) => l.id === targetListId);
    if (idx >= 0) {
      destLists.splice(idx, 0, moving);
    } else {
      destLists.push(moving);
    }
  } else {
    destLists.push(moving);
  }

  destLists.forEach((item, index) => {
    item.order = index;
  });

  normalizeColumnOrders();
  await commitState();
}

function renderClock() {
  const style = appState.clockStyle || 'off';
  const isBottom = style === 'bottom-pill' || style === 'bottom-minimal';
  document.body.classList.toggle('has-bottom-clock', isBottom);

  if (style === 'off') {
    clockWidget.hidden = true;
    clockWidget.className = 'clock-widget';
    clockWidget.innerHTML = '';
    return;
  }

  const now = new Date();
  const is24h = appState.clockFormat === '24h';
  const parts = new Intl.DateTimeFormat(undefined, {
    hour: is24h ? '2-digit' : 'numeric',
    minute: '2-digit',
    hour12: !is24h,
  }).formatToParts(now);

  const periodPart = !is24h
    ? parts.find((part) => part.type === 'dayPeriod')?.value?.toUpperCase() || ''
    : '';
  const timeCore = parts
    .filter((part) => part.type !== 'dayPeriod')
    .map((part) => part.value)
    .join('')
    .trim();

  const dateStr = appState.clockShowDate
    ? new Intl.DateTimeFormat(undefined, {
        weekday: style === 'ambient-sky' ? 'long' : 'short',
        month: 'short',
        day: 'numeric',
      }).format(now)
    : '';

  clockWidget.className = `clock-widget is-${style}`;
  clockWidget.innerHTML = '';

  if (style === 'ambient-sky') {
    if (dateStr) {
      const dateEl = document.createElement('div');
      dateEl.className = 'clock-ambient-date';
      dateEl.textContent = dateStr;
      clockWidget.appendChild(dateEl);
    }
    const timeEl = document.createElement('div');
    timeEl.className = 'clock-ambient-time';
    timeEl.appendChild(document.createTextNode(timeCore));
    if (periodPart) {
      const periodEl = document.createElement('span');
      periodEl.className = 'clock-ambient-period';
      periodEl.textContent = periodPart;
      timeEl.appendChild(periodEl);
    }
    clockWidget.appendChild(timeEl);
  } else {
    clockWidget.appendChild(document.createTextNode(timeCore));
    if (periodPart) {
      const periodEl = document.createElement('span');
      periodEl.className = 'clock-period';
      periodEl.textContent = periodPart;
      clockWidget.appendChild(periodEl);
    }
    if (dateStr) {
      clockWidget.appendChild(document.createTextNode(`  ·  ${dateStr}`));
    }
  }

  clockWidget.hidden = false;
}

function updateSettingsUI() {
  columnSelect.querySelectorAll('.seg-btn').forEach((btn) => {
    const val = btn.dataset.cols === 'auto' ? 'auto' : Number(btn.dataset.cols);
    btn.classList.toggle('is-active', appState.columnCount === val);
  });

  const currentCardStyle = appState.cardStyle || 'glass';
  cardStyleSelect.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.cardStyle === currentCardStyle);
  });

  const currentClock = appState.clockStyle || 'off';
  const isClockOn = currentClock !== 'off';
  if (isClockOn) {
    lastActiveClockStyle = currentClock;
  }

  clockEnabledToggle.classList.toggle('is-on', isClockOn);
  clockEnabledToggle.setAttribute('aria-checked', String(isClockOn));
  clockEnabledLabel.textContent = isClockOn ? 'On' : 'Off';

  clockStyleSelect.classList.toggle('is-dimmed', !isClockOn);
  clockStyleSelect.querySelectorAll('.clock-card-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.clockStyle === currentClock);
  });
  clockOptionsRow.hidden = !isClockOn;

  clockFormatSelect.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.clockFormat === appState.clockFormat);
  });
  const dateOn = Boolean(appState.clockShowDate);
  clockDateToggle.classList.toggle('is-active', dateOn);
  clockDateToggle.textContent = dateOn ? 'Show Date ✓' : 'Show Date';

  bgPresetSelect.querySelectorAll('.bg-preset-btn').forEach((btn) => {
    btn.classList.toggle('is-active', appState.backgroundPreset === btn.dataset.preset);
  });

  if (document.activeElement !== bgUrlInput) {
    bgUrlInput.value = appState.backgroundPreset === 'url' ? appState.backgroundUrl : '';
  }
}

async function applyBackground() {
  const preset = appState.backgroundPreset || 'aurora';
  if (preset === 'url' && appState.backgroundUrl) {
    bgLayer.style.backgroundImage = `url("${appState.backgroundUrl.replace(/"/g, '\\"')}")`;
    return;
  }

  if (preset === 'upload') {
    const uploadedDataUrl = await loadCustomBackgroundImage();
    if (uploadedDataUrl && /^data:image\//i.test(uploadedDataUrl)) {
      bgLayer.style.backgroundImage = `url("${uploadedDataUrl}")`;
      return;
    }
  }

  const builtin = BUILTIN_BG_PRESETS.has(preset) ? preset : 'aurora';
  bgLayer.style.backgroundImage = `url("assets/${builtin}.svg")`;
}

function render() {
  document.body.classList.toggle(
    'is-transparent-cards',
    appState.cardStyle === 'transparent'
  );
  const cols = getEffectiveColumnCount();
  boardEl.style.setProperty('--cols', String(cols));
  boardEl.innerHTML = '';

  for (let c = 0; c < cols; c += 1) {
    const colEl = document.createElement('div');
    colEl.className = 'column';
    colEl.dataset.column = String(c);

    const listsInCol = getColumnLists(c, cols);
    listsInCol.forEach((list) => {
      colEl.appendChild(createListBlock(list));
    });

    colEl.appendChild(createAddListZone(c));
    boardEl.appendChild(colEl);
  }

  emptyHintEl.hidden = appState.lists.length > 0 || activeCreatingColumn !== null;
  updateSettingsUI();
  applyBackground();
  renderClock();
}

function bindGlobalEvents() {
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    if (appState.columnCount !== 'auto') return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => render(), 100);
  });

  chromeCustomizeBtn.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      chrome.tabs.create({ url: 'chrome://settings/appearance' });
    } else {
      showToast('Open chrome://settings/appearance in Chrome');
    }
  });

  bgBtn.addEventListener('click', () => {
    updateSettingsUI();
    bgModal.hidden = false;
  });

  bgModalClose.addEventListener('click', () => {
    bgModal.hidden = true;
  });

  bgModal.addEventListener('click', (e) => {
    if (e.target === bgModal) {
      bgModal.hidden = true;
    }
  });

  settingsBtn.addEventListener('click', () => {
    updateSettingsUI();
    settingsModal.hidden = false;
  });

  settingsClose.addEventListener('click', () => {
    settingsModal.hidden = true;
  });

  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) {
      settingsModal.hidden = true;
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!recoverModal.hidden) {
        declineBookmarkRecovery();
      } else if (!confirmModal.hidden) {
        closeConfirmModal();
      } else if (!linkModal.hidden) {
        closeLinkModal();
      } else if (!bgModal.hidden) {
        bgModal.hidden = true;
      } else if (!settingsModal.hidden) {
        settingsModal.hidden = true;
      }
    }
  });

  recoverModalClose.addEventListener('click', declineBookmarkRecovery);
  recoverModalDecline.addEventListener('click', declineBookmarkRecovery);
  recoverModal.addEventListener('click', (e) => {
    if (e.target === recoverModal) {
      declineBookmarkRecovery();
    }
  });
  recoverModalAccept.addEventListener('click', async () => {
    if (!pendingRecoveredLists) {
      recoverModal.hidden = true;
      return;
    }
    const recovered = pendingRecoveredLists;
    pendingRecoveredLists = null;
    recoverModal.hidden = true;
    appState.lists = recovered;
    await commitState();
    showToast(
      `Recovered ${recovered.length} ${recovered.length === 1 ? 'list' : 'lists'} from Chrome Bookmarks`
    );
  });

  confirmModalClose.addEventListener('click', closeConfirmModal);
  confirmModalCancel.addEventListener('click', closeConfirmModal);
  confirmModal.addEventListener('click', (e) => {
    if (e.target === confirmModal) {
      closeConfirmModal();
    }
  });
  confirmModalDelete.addEventListener('click', async () => {
    if (!pendingDeleteListId) {
      closeConfirmModal();
      return;
    }
    const target = appState.lists.find((item) => item.id === pendingDeleteListId);
    const deletedName = target?.heading || 'list';
    const snapshot = structuredClone(appState);
    appState.lists = appState.lists.filter(
      (item) => item.id !== pendingDeleteListId
    );
    normalizeColumnOrders();
    closeConfirmModal();
    await commitState();
    showToast(`Deleted "${deletedName}"`, snapshot);
  });

  linkModalClose.addEventListener('click', closeLinkModal);
  linkModalCancel.addEventListener('click', closeLinkModal);
  linkModal.addEventListener('click', (e) => {
    if (e.target === linkModal) {
      closeLinkModal();
    }
  });

  linkUrlInput.addEventListener('input', () => {
    linkModalError.hidden = true;
    updateUrlPreviewIcon(linkUrlInput.value);
    scheduleModalTitleFetch(linkUrlInput.value);
  });

  linkTitleInput.addEventListener('input', () => {
    isTitleAutoFilled = false;
  });

  linkModalForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!linkModalState) return;

    const safeUrl = normalizeUrl(linkUrlInput.value);
    if (!safeUrl) {
      linkModalError.textContent = 'Enter a valid website URL (e.g. coursera.org).';
      linkModalError.hidden = false;
      linkUrlInput.focus();
      return;
    }

    const manualTitle = linkTitleInput.value.trim();
    const fallbackTitle = deriveTitleFromUrl(safeUrl);
    const title = manualTitle || fallbackTitle;
    const shouldFetchInBackground = !manualTitle;
    const targetList = appState.lists.find((l) => l.id === linkModalState.listId);
    if (!targetList) {
      closeLinkModal();
      return;
    }

    const excludeId =
      linkModalState.mode === 'edit' ? linkModalState.linkId : null;
    if (hasDuplicateUrl(targetList.links, safeUrl, excludeId)) {
      linkModalError.textContent = `This link is already saved under "${targetList.heading}".`;
      linkModalError.hidden = false;
      linkUrlInput.focus();
      linkUrlInput.select();
      return;
    }

    if (linkModalState.mode === 'edit') {
      const targetLink = targetList.links.find(
        (item) => item.id === linkModalState.linkId
      );
      if (targetLink) {
        targetLink.url = safeUrl;
        targetLink.title = title;
      }
      const editLinkId = linkModalState.linkId;
      closeLinkModal();
      await commitState();
      if (shouldFetchInBackground) {
        resolveAndPersistTitle(targetList.id, editLinkId, safeUrl, fallbackTitle);
      }
      return;
    }

    const newLinkId = createId('link');
    targetList.links.push({
      id: newLinkId,
      title,
      url: safeUrl,
    });
    closeLinkModal();
    await commitState();
    if (shouldFetchInBackground) {
      resolveAndPersistTitle(targetList.id, newLinkId, safeUrl, fallbackTitle);
    }
  });

  columnSelect.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const val = btn.dataset.cols === 'auto' ? 'auto' : Number(btn.dataset.cols);
      appState.columnCount = val;
      normalizeColumnOrders();
      await commitState();
    });
  });

  cardStyleSelect.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      appState.cardStyle = btn.dataset.cardStyle === 'transparent' ? 'transparent' : 'glass';
      await commitState();
    });
  });

  clockEnabledToggle.addEventListener('click', async () => {
    const isOn = (appState.clockStyle || 'off') !== 'off';
    appState.clockStyle = isOn ? 'off' : lastActiveClockStyle;
    await commitState();
  });

  clockStyleSelect.querySelectorAll('.clock-card-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      appState.clockStyle = btn.dataset.clockStyle;
      lastActiveClockStyle = btn.dataset.clockStyle;
      await commitState();
    });
  });

  clockFormatSelect.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      appState.clockFormat = btn.dataset.clockFormat === '24h' ? '24h' : '12h';
      await commitState();
    });
  });

  clockDateToggle.addEventListener('click', async () => {
    appState.clockShowDate = !appState.clockShowDate;
    await commitState();
  });

  bgPresetSelect.querySelectorAll('.bg-preset-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      appState.backgroundPreset = btn.dataset.preset;
      await commitState();
    });
  });

  bgUrlApply.addEventListener('click', async () => {
    const safeUrl = normalizeUrl(bgUrlInput.value);
    if (!safeUrl) {
      showToast('Enter a valid image URL (https://...)');
      bgUrlInput.focus();
      return;
    }
    appState.backgroundPreset = 'url';
    appState.backgroundUrl = safeUrl;
    await commitState();
    showToast('Wallpaper updated');
  });

  bgUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      bgUrlApply.click();
    }
  });

  bgUploadBtn.addEventListener('click', () => {
    bgUploadInput.click();
  });

  bgUploadInput.addEventListener('change', () => {
    const file = bgUploadInput.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select an image file');
      bgUploadInput.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        await saveCustomBackgroundImage(reader.result);
        appState.backgroundPreset = 'upload';
        await commitState();
        showToast('Custom wallpaper applied');
      }
      bgUploadInput.value = '';
    };
    reader.readAsDataURL(file);
  });

  exportBtn.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(appState, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tabdeck-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup exported');
  });

  importBtn.addEventListener('click', () => {
    importFileInput.click();
  });

  importFileInput.addEventListener('change', async () => {
    const file = importFileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const snapshot = structuredClone(appState);
      await commitState(parsed);
      settingsModal.hidden = true;
      showToast('Backup imported', snapshot);
    } catch {
      showToast('Invalid JSON backup file');
    } finally {
      importFileInput.value = '';
    }
  });

  backupBookmarksBtn.addEventListener('click', async () => {
    if (appState.lists.length === 0) {
      showToast('Add at least one list before backing up');
      return;
    }
    await backupListsToBookmarks(appState);
    settingsModal.hidden = true;
    showToast(
      `Backed up ${appState.lists.length} ${appState.lists.length === 1 ? 'list' : 'lists'} to Chrome Bookmarks`
    );
  });

  restoreBookmarksBtn.addEventListener('click', async () => {
    const bookmarkLists = await readListsFromBookmarks();
    if (bookmarkLists.length === 0) {
      showToast('No TabDeck folder found in Chrome Bookmarks');
      return;
    }

    const snapshot = structuredClone(appState);
    if (appState.lists.length === 0) {
      appState.lists = bookmarkLists;
    } else {
      const cols = getEffectiveColumnCount();
      bookmarkLists.forEach((bmList) => {
        const existing = appState.lists.find(
          (l) => l.heading.toLowerCase() === bmList.heading.toLowerCase()
        );
        if (existing) {
          bmList.links.forEach((link) => {
            if (!hasDuplicateUrl(existing.links, link.url)) {
              existing.links.push(link);
            }
          });
        } else {
          const targetCol = bmList.column >= cols ? cols - 1 : bmList.column;
          const colOrder = getColumnLists(targetCol, cols).length;
          appState.lists.push({
            ...bmList,
            column: targetCol,
            order: colOrder,
          });
        }
      });
    }

    await commitState();
    settingsModal.hidden = true;
    showToast(
      `Restored ${bookmarkLists.length} ${bookmarkLists.length === 1 ? 'list' : 'lists'} from Chrome Bookmarks`,
      snapshot
    );
  });
}

async function declineBookmarkRecovery() {
  pendingRecoveredLists = null;
  recoverModal.hidden = true;
  // Save current empty state without wiping the previous Chrome Bookmarks backup
  await saveState(appState, { skipBookmarkMirror: true });
}

async function init() {
  appState = await loadState();
  bindGlobalEvents();
  render();
  setInterval(renderClock, 10000);

  if (isFreshInstallState()) {
    const previousLists = await readListsFromBookmarks();
    if (previousLists.length > 0) {
      pendingRecoveredLists = previousLists;
      const totalLinks = previousLists.reduce(
        (sum, list) => sum + list.links.length,
        0
      );
      recoverModalDesc.textContent = `You have ${previousLists.length} saved ${
        previousLists.length === 1 ? 'list' : 'lists'
      } (${totalLinks} ${
        totalLinks === 1 ? 'link' : 'links'
      }) from a previous install in Chrome Bookmarks. Do you want to recover them?`;
      recoverModal.hidden = false;
      queueMicrotask(() => recoverModalAccept.focus());
    }
  }

  subscribeStateChanges((updated) => {
    appState = updated;
    render();
  });
}

init();
