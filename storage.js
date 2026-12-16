/**
 * Shared storage and URL helpers for TabDeck (New Tab & Toolbar Popup).
 * Stores lists directly in chrome.storage.sync with automatic fallback to
 * localStorage when previewed outside the Chrome extension runtime.
 */

export const STORAGE_KEY = 'tablists_state_v1';
export const CUSTOM_BG_KEY = 'tablists_custom_bg_v1';
export const BOOKMARK_ROOT_NAME = 'TabDeck';
const LEGACY_BOOKMARK_ROOT_NAME = 'TabLists';
export const BUILTIN_BG_PRESETS = new Set([
  'nature',
  'mountains',
  'oceans',
  'forest',
  'skyline',
  'cities',
  'aurora',
  'waves',
  'dusk',
]);
export const VALID_BG_PRESETS = new Set([...BUILTIN_BG_PRESETS, 'url', 'upload']);
export const VALID_CLOCK_STYLES = new Set([
  'off',
  'bottom-pill',
  'bottom-minimal',
  'top-pill',
  'ambient-sky',
]);

export const DEFAULT_STATE = {
  columnCount: 'auto', // 'auto' (4-5 responsive), 4, or 5
  cardStyle: 'glass', // 'glass' | 'transparent'
  backgroundPreset: 'aurora', // built-in genre | 'url' | 'upload'
  backgroundUrl: '',
  clockStyle: 'off', // 'off' | 'bottom-pill' | 'bottom-minimal' | 'top-pill' | 'ambient-sky'
  clockFormat: '12h', // '12h' | '24h'
  clockShowDate: true,
  lists: [], // { id, column, order, heading, links: [{ id, title, url }] }
};

function hasChromeStorage() {
  return (
    typeof chrome !== 'undefined' &&
    chrome.storage &&
    chrome.storage.sync
  );
}

function hasChromeBookmarks() {
  return typeof chrome !== 'undefined' && Boolean(chrome.bookmarks);
}

let hadStoredStateOnLoad = false;
let bookmarkSyncChain = Promise.resolve();

export function isFreshInstallState() {
  return !hadStoredStateOnLoad;
}

async function getOtherBookmarksFolderId() {
  const tree = await chrome.bookmarks.getTree();
  const rootChildren = tree?.[0]?.children || [];
  const other =
    rootChildren.find((node) => node.folderType === 'other' || node.id === '2') ||
    rootChildren[rootChildren.length - 1];
  return other?.id || null;
}

async function findTabDeckBookmarkFolder(createIfMissing = false) {
  if (!hasChromeBookmarks()) return null;
  const otherId = await getOtherBookmarksFolderId();
  if (!otherId) return null;

  const children = await chrome.bookmarks.getChildren(otherId);
  const existing = children.find(
    (node) => !node.url && node.title === BOOKMARK_ROOT_NAME
  );
  if (existing) return existing;

  const legacy = children.find(
    (node) => !node.url && node.title === LEGACY_BOOKMARK_ROOT_NAME
  );
  if (legacy) {
    if (createIfMissing) {
      return chrome.bookmarks.update(legacy.id, { title: BOOKMARK_ROOT_NAME });
    }
    return legacy;
  }

  if (!createIfMissing) return null;

  return chrome.bookmarks.create({
    parentId: otherId,
    title: BOOKMARK_ROOT_NAME,
  });
}

async function reconcileBookmarkFolderLinks(folderId, links) {
  const existingChildren = await chrome.bookmarks.getChildren(folderId);
  const available = [...existingChildren];

  for (let i = 0; i < links.length; i += 1) {
    const link = links[i];
    const targetUrl = getComparableUrl(link.url);
    const matchIdx = available.findIndex(
      (node) => node.url && getComparableUrl(node.url) === targetUrl
    );

    if (matchIdx !== -1) {
      const [matched] = available.splice(matchIdx, 1);
      if (matched.title !== link.title) {
        await chrome.bookmarks.update(matched.id, { title: link.title });
      }
      if (matched.index !== i) {
        await chrome.bookmarks.move(matched.id, { parentId: folderId, index: i });
      }
    } else {
      await chrome.bookmarks.create({
        parentId: folderId,
        title: link.title,
        url: link.url,
        index: i,
      });
    }
  }

  for (const stale of available) {
    if (stale.url) {
      await chrome.bookmarks.remove(stale.id);
    } else {
      await chrome.bookmarks.removeTree(stale.id);
    }
  }
}

async function runBookmarkMirror(state) {
  if (!hasChromeBookmarks()) return;
  try {
    if (!state.lists || state.lists.length === 0) {
      const rootFolder = await findTabDeckBookmarkFolder(false);
      if (!rootFolder) return;
      const children = await chrome.bookmarks.getChildren(rootFolder.id);
      for (const child of children) {
        if (child.url) {
          await chrome.bookmarks.remove(child.id);
        } else {
          await chrome.bookmarks.removeTree(child.id);
        }
      }
      return;
    }

    const rootFolder = await findTabDeckBookmarkFolder(true);
    if (!rootFolder) return;

    const sortedLists = [...state.lists].sort(
      (a, b) => a.column - b.column || a.order - b.order
    );
    const existingChildren = await chrome.bookmarks.getChildren(rootFolder.id);
    const availableFolders = existingChildren.filter((node) => !node.url);

    // Remove stray loose links inside TabDeck root so it mirrors cleanly
    for (const child of existingChildren) {
      if (child.url) {
        await chrome.bookmarks.remove(child.id);
      }
    }

    for (let i = 0; i < sortedLists.length; i += 1) {
      const list = sortedLists[i];
      const matchIdx = availableFolders.findIndex(
        (folder) => folder.title === list.heading
      );

      let folderId;
      if (matchIdx !== -1) {
        const [matched] = availableFolders.splice(matchIdx, 1);
        folderId = matched.id;
        if (matched.index !== i) {
          await chrome.bookmarks.move(folderId, {
            parentId: rootFolder.id,
            index: i,
          });
        }
      } else {
        const created = await chrome.bookmarks.create({
          parentId: rootFolder.id,
          title: list.heading,
          index: i,
        });
        folderId = created.id;
      }

      await reconcileBookmarkFolderLinks(folderId, list.links);
    }

    for (const staleFolder of availableFolders) {
      await chrome.bookmarks.removeTree(staleFolder.id);
    }
  } catch {
    // Bookmark mirror should never block normal state saving
  }
}

export function backupListsToBookmarks(state) {
  if (!hasChromeBookmarks()) return Promise.resolve();
  const snapshot = sanitizeState(state);
  bookmarkSyncChain = bookmarkSyncChain
    .then(() => runBookmarkMirror(snapshot))
    .catch(() => {});
  return bookmarkSyncChain;
}

export async function readListsFromBookmarks() {
  if (!hasChromeBookmarks()) return [];
  try {
    const rootFolder = await findTabDeckBookmarkFolder(false);
    if (!rootFolder) return [];

    const children = await chrome.bookmarks.getChildren(rootFolder.id);
    const folders = children.filter((node) => !node.url);
    const looseLinks = children.filter((node) => Boolean(node.url));
    const restored = [];

    for (let i = 0; i < folders.length; i += 1) {
      const folder = folders[i];
      const subItems = await chrome.bookmarks.getChildren(folder.id);
      const links = subItems
        .filter((node) => Boolean(node.url))
        .map((node) => {
          const safeUrl = normalizeUrl(node.url);
          if (!safeUrl) return null;
          return {
            id: createId('link'),
            title: node.title?.trim() || deriveTitleFromUrl(safeUrl),
            url: safeUrl,
          };
        })
        .filter(Boolean);

      restored.push({
        id: createId('list'),
        column: i % 5,
        order: Math.floor(i / 5),
        heading: folder.title?.trim() || 'Untitled',
        links,
      });
    }

    if (looseLinks.length > 0) {
      const idx = restored.length;
      restored.push({
        id: createId('list'),
        column: idx % 5,
        order: Math.floor(idx / 5),
        heading: 'Saved Bookmarks',
        links: looseLinks
          .map((node) => {
            const safeUrl = normalizeUrl(node.url);
            if (!safeUrl) return null;
            return {
              id: createId('link'),
              title: node.title?.trim() || deriveTitleFromUrl(safeUrl),
              url: safeUrl,
            };
          })
          .filter(Boolean),
      });
    }

    return restored;
  } catch {
    return [];
  }
}

/**
 * Normalizes a user-entered URL and ensures a safe http(s) scheme.
 * Returns null if the URL is empty or uses an unsafe scheme.
 */
export function normalizeUrl(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;

  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    return null;
  }

  const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Canonicalizes a normalized URL for duplicate comparison (ignores trailing slashes
 * on paths and standardizes lowercase origin).
 */
export function getComparableUrl(raw) {
  const safe = normalizeUrl(raw);
  if (!safe) return '';
  try {
    const parsed = new URL(safe);
    const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.origin.toLowerCase()}${cleanPath}${parsed.search}${parsed.hash}`;
  } catch {
    return safe;
  }
}

export function hasDuplicateUrl(links, candidateUrl, excludeLinkId = null) {
  const target = getComparableUrl(candidateUrl);
  if (!target || !Array.isArray(links)) return false;
  return links.some(
    (item) =>
      item &&
      item.id !== excludeLinkId &&
      getComparableUrl(item.url) === target
  );
}

/**
 * Produces a readable fallback title from a URL when the user leaves title blank.
 */
export function deriveTitleFromUrl(url) {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, '');
    const base = hostname.split('.')[0] || hostname;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return url;
  }
}

/**
 * Resolves Chrome's MV3 _favicon API URL when running as an extension.
 */
export function getFaviconUrl(pageUrl, size = 32) {
  if (
    typeof chrome !== 'undefined' &&
    chrome.runtime &&
    typeof chrome.runtime.getURL === 'function'
  ) {
    const url = new URL(chrome.runtime.getURL('/_favicon/'));
    url.searchParams.set('pageUrl', pageUrl);
    url.searchParams.set('size', String(size));
    return url.toString();
  }
  return '';
}

/**
 * Returns ordered favicon URL candidates:
 * 1) Chrome's local _favicon cache (preserves exact app icons like Gmail M)
 * 2) www. variant in Chrome's _favicon cache (handles youtube.com vs www.youtube.com)
 * 3) Google S2 64x64 favicon & DuckDuckGo icon fallback for unvisited domains
 */
export function getFaviconCandidates(pageUrl) {
  const safeUrl = normalizeUrl(pageUrl);
  if (!safeUrl) return [];

  const candidates = [];
  const chromeFavicon = getFaviconUrl(safeUrl, 32);
  if (chromeFavicon) {
    candidates.push(chromeFavicon);
  }

  try {
    const { hostname } = new URL(safeUrl);
    const isLocal =
      hostname === 'localhost' ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);

    if (!isLocal && hostname.includes('.')) {
      if (!hostname.startsWith('www.')) {
        const wwwFavicon = getFaviconUrl(`https://www.${hostname}/`, 32);
        if (wwwFavicon) candidates.push(wwwFavicon);
      }
      candidates.push(
        `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`,
        `https://icons.duckduckgo.com/ip3/${encodeURIComponent(hostname)}.ico`
      );
    }
  } catch {
    // Ignore parse errors
  }

  return candidates;
}

let chromeDefaultGlobePromise = null;

function imageToSignature(img) {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, 32, 32);
  return canvas.toDataURL();
}

function getChromeDefaultGlobeSignature() {
  if (chromeDefaultGlobePromise) return chromeDefaultGlobePromise;

  const probeUrl = getFaviconUrl('https://__tablists_probe__.invalid/', 32);
  if (!probeUrl) {
    chromeDefaultGlobePromise = Promise.resolve(null);
    return chromeDefaultGlobePromise;
  }

  chromeDefaultGlobePromise = new Promise((resolve) => {
    const probe = new Image();
    probe.addEventListener('load', () => {
      try {
        resolve(imageToSignature(probe));
      } catch {
        resolve(null);
      }
    });
    probe.addEventListener('error', () => resolve(null));
    probe.src = probeUrl;
  });

  return chromeDefaultGlobePromise;
}

/**
 * Checks whether a loaded same-origin _favicon/ image is Chrome's generic gray globe.
 */
export async function isChromeDefaultFavicon(img) {
  try {
    const defaultSig = await getChromeDefaultGlobeSignature();
    if (!defaultSig) return false;
    return imageToSignature(img) === defaultSig;
  } catch {
    return false;
  }
}

export function createId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function sanitizeState(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_STATE, lists: [] };
  }

  const columnCount =
    raw.columnCount === 4 || raw.columnCount === 5 ? raw.columnCount : 'auto';
  const cardStyle = raw.cardStyle === 'transparent' ? 'transparent' : 'glass';
  const backgroundPreset = VALID_BG_PRESETS.has(raw.backgroundPreset)
    ? raw.backgroundPreset
    : 'aurora';
  const backgroundUrl = normalizeUrl(raw.backgroundUrl) || '';
  const clockStyle = VALID_CLOCK_STYLES.has(raw.clockStyle)
    ? raw.clockStyle
    : 'off';
  const clockFormat = raw.clockFormat === '24h' ? '24h' : '12h';
  const clockShowDate = raw.clockShowDate !== false;

  const lists = Array.isArray(raw.lists)
    ? raw.lists
        .filter((item) => item && typeof item.heading === 'string')
        .map((item, idx) => ({
          id: typeof item.id === 'string' ? item.id : createId('list'),
          column: Number.isInteger(item.column) && item.column >= 0 ? item.column : 0,
          order: Number.isInteger(item.order) ? item.order : idx,
          heading: item.heading.trim() || 'Untitled',
          links: Array.isArray(item.links)
            ? (() => {
                const seen = new Set();
                return item.links
                  .map((link) => {
                    const safeUrl = normalizeUrl(link?.url);
                    if (!safeUrl) return null;
                    const key = getComparableUrl(safeUrl);
                    if (seen.has(key)) return null;
                    seen.add(key);
                    return {
                      id: typeof link.id === 'string' ? link.id : createId('link'),
                      title:
                        typeof link.title === 'string' && link.title.trim()
                          ? link.title.trim()
                          : deriveTitleFromUrl(safeUrl),
                      url: safeUrl,
                    };
                  })
                  .filter(Boolean);
              })()
            : [],
        }))
    : [];

  return {
    columnCount,
    cardStyle,
    backgroundPreset,
    backgroundUrl,
    clockStyle,
    clockFormat,
    clockShowDate,
    lists,
  };
}

async function readLocalValue(key, fallback = null) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      const data = await chrome.storage.local.get(key);
      if (data && key in data) return data[key];
    } catch {
      // Fallback below
    }
  }
  try {
    const raw = localStorage.getItem(key);
    return raw !== null ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

async function writeLocalValue(key, value) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      await chrome.storage.local.set({ [key]: value });
      return;
    } catch {
      // Fallback below
    }
  }
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota errors
  }
}

export async function loadCustomBackgroundImage() {
  const value = await readLocalValue(CUSTOM_BG_KEY, '');
  return typeof value === 'string' ? value : '';
}

export async function saveCustomBackgroundImage(dataUrl) {
  await writeLocalValue(CUSTOM_BG_KEY, dataUrl);
}

export async function loadState() {
  hadStoredStateOnLoad = false;

  if (hasChromeStorage()) {
    try {
      const syncData = await chrome.storage.sync.get(STORAGE_KEY);
      if (syncData && syncData[STORAGE_KEY]) {
        hadStoredStateOnLoad = true;
        const loaded = sanitizeState(syncData[STORAGE_KEY]);
        if (loaded.lists.length > 0) {
          backupListsToBookmarks(loaded);
        }
        return loaded;
      }
      if (chrome.storage.local) {
        const localData = await chrome.storage.local.get(STORAGE_KEY);
        if (localData && localData[STORAGE_KEY]) {
          hadStoredStateOnLoad = true;
          const loaded = sanitizeState(localData[STORAGE_KEY]);
          if (loaded.lists.length > 0) {
            backupListsToBookmarks(loaded);
          }
          return loaded;
        }
      }
      return sanitizeState(DEFAULT_STATE);
    } catch {
      // Fallback to localStorage below if storage API rejects
    }
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      hadStoredStateOnLoad = true;
      return sanitizeState(JSON.parse(raw));
    }
    return sanitizeState(DEFAULT_STATE);
  } catch {
    return sanitizeState(DEFAULT_STATE);
  }
}

export async function saveState(state, { skipBookmarkMirror = false } = {}) {
  const clean = sanitizeState(state);

  if (hasChromeStorage()) {
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: clean });
      if (!skipBookmarkMirror) {
        backupListsToBookmarks(clean);
      }
      return clean;
    } catch {
      // Fall back to chrome.storage.local if sync quota is exceeded
      if (chrome.storage.local) {
        await chrome.storage.local.set({ [STORAGE_KEY]: clean });
        if (!skipBookmarkMirror) {
          backupListsToBookmarks(clean);
        }
        return clean;
      }
    }
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors in fallback mode
  }
  return clean;
}

export function subscribeStateChanges(onChange) {
  if (
    typeof chrome !== 'undefined' &&
    chrome.storage &&
    chrome.storage.onChanged
  ) {
    const handler = (changes, areaName) => {
      if ((areaName === 'sync' || areaName === 'local') && changes[STORAGE_KEY]) {
        onChange(sanitizeState(changes[STORAGE_KEY].newValue));
      }
    };
    chrome.storage.onChanged.addListener(handler);
    return () => chrome.storage.onChanged.removeListener(handler);
  }

  const windowHandler = (event) => {
    if (event.key === STORAGE_KEY && event.newValue) {
      try {
        onChange(sanitizeState(JSON.parse(event.newValue)));
      } catch {
        // Ignore malformed external JSON
      }
    }
  };
  window.addEventListener('storage', windowHandler);
  return () => window.removeEventListener('storage', windowHandler);
}

const BLOCKED_TITLE_PATTERNS = [
  /^just a moment\.{0,3}$/i,
  /^attention required!/i,
  /^access denied$/i,
  /^403 forbidden$/i,
  /^404 not found$/i,
  /^security check$/i,
];

/**
 * Attempts to fetch the <title> (or og:title) of an external HTML page.
 * Reads at most ~64 KB and aborts after timeoutMs so saving never stalls.
 */
export async function fetchPageTitle(rawUrl, timeoutMs = 4500) {
  const safeUrl = normalizeUrl(rawUrl);
  if (!safeUrl) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(safeUrl, {
      method: 'GET',
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'follow',
    });

    if (!response.ok) return null;

    const contentType = response.headers.get('content-type') || '';
    if (
      contentType &&
      !contentType.includes('text/html') &&
      !contentType.includes('application/xhtml+xml')
    ) {
      return null;
    }

    let html = '';
    if (response.body && response.body.getReader) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let bytesRead = 0;
      const MAX_BYTES = 65536;

      while (bytesRead < MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        bytesRead += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (/<\/head>/i.test(html) || /<\/title>/i.test(html)) {
          await reader.cancel().catch(() => {});
          break;
        }
      }
      html += decoder.decode();
    } else {
      html = (await response.text()).slice(0, 65536);
    }

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rawTitle =
      doc.querySelector('title')?.textContent ||
      doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
      doc.querySelector('meta[name="title"]')?.getAttribute('content') ||
      '';

    const cleaned = rawTitle.replace(/\s+/g, ' ').trim();
    if (!cleaned) return null;
    if (BLOCKED_TITLE_PATTERNS.some((re) => re.test(cleaned))) return null;

    return cleaned.slice(0, 120);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
