import {
  createId,
  deriveTitleFromUrl,
  fetchPageTitle,
  hasDuplicateUrl,
  loadState,
  normalizeUrl,
  saveState,
} from './storage.js';

const NEW_LIST_VALUE = '__new__';

const form = document.getElementById('save-form');
const titleInput = document.getElementById('link-title');
const urlInput = document.getElementById('link-url');
const listSelect = document.getElementById('list-select');
const newListFields = document.getElementById('new-list-fields');
const newHeadingInput = document.getElementById('new-heading');
const newColumnSelect = document.getElementById('new-column');
const statusMsg = document.getElementById('status-msg');

let appState = null;

function setStatus(text, isError = false) {
  statusMsg.textContent = text;
  statusMsg.className = `status-msg ${isError ? 'is-error' : 'is-success'}`;
  statusMsg.hidden = false;
}

function populateHeadingOptions() {
  listSelect.innerHTML = '';

  const sorted = [...appState.lists].sort(
    (a, b) => a.column - b.column || a.order - b.order
  );

  sorted.forEach((list) => {
    const opt = document.createElement('option');
    opt.value = list.id;
    opt.textContent = list.heading;
    listSelect.appendChild(opt);
  });

  const createOpt = document.createElement('option');
  createOpt.value = NEW_LIST_VALUE;
  createOpt.textContent = '+ Create new heading...';
  listSelect.appendChild(createOpt);

  if (sorted.length === 0) {
    listSelect.value = NEW_LIST_VALUE;
    newListFields.hidden = false;
  } else {
    listSelect.value = sorted[0].id;
    newListFields.hidden = true;
  }
}

async function prefillActiveTab() {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url && /^https?:\/\//i.test(tab.url)) {
      urlInput.value = tab.url;
      titleInput.value = tab.title || deriveTitleFromUrl(tab.url);
    }
  } catch {
    // Ignore if unavailable outside regular browser tabs (e.g. chrome://newtab)
  }
}

listSelect.addEventListener('change', () => {
  const isNew = listSelect.value === NEW_LIST_VALUE;
  newListFields.hidden = !isNew;
  if (isNew) {
    newHeadingInput.focus();
  }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  statusMsg.hidden = true;

  const safeUrl = normalizeUrl(urlInput.value);
  if (!safeUrl) {
    setStatus('Please enter a valid http/https URL.', true);
    urlInput.focus();
    return;
  }

  let title = titleInput.value.trim();
  if (!title) {
    title = (await fetchPageTitle(safeUrl, 2500)) || deriveTitleFromUrl(safeUrl);
  }
  let targetList = null;

  if (listSelect.value === NEW_LIST_VALUE) {
    const heading = newHeadingInput.value.trim();
    if (!heading) {
      setStatus('Please enter a heading name.', true);
      newHeadingInput.focus();
      return;
    }
    const column = Number(newColumnSelect.value) || 0;
    const colOrder = appState.lists.filter((l) => l.column === column).length;
    targetList = {
      id: createId('list'),
      column,
      order: colOrder,
      heading,
      links: [],
    };
    appState.lists.push(targetList);
  } else {
    targetList = appState.lists.find((l) => l.id === listSelect.value);
  }

  if (!targetList) {
    setStatus('Select a valid heading.', true);
    return;
  }

  if (hasDuplicateUrl(targetList.links, safeUrl)) {
    setStatus(`Already saved under "${targetList.heading}".`, true);
    return;
  }

  targetList.links.push({
    id: createId('link'),
    title,
    url: safeUrl,
  });

  await saveState(appState);
  setStatus(`Saved under "${targetList.heading}"`);
  setTimeout(() => window.close(), 650);
});

async function init() {
  appState = await loadState();
  populateHeadingOptions();
  await prefillActiveTab();
}

init();
