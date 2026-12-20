// Uploader page for the GitHub Pages build. It reads and writes the repo through
// the GitHub API with the token the person saved in this browser.
import { createClient, toBase64 } from './github.js';
import { renderIndex, renderItem, renderCategory, slugify, fileName, formatSize, formatDate } from './render.js';

const TOKEN_KEY = 'csrLibraryToken';
const MAX_FILE_BYTES = 100 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
const fileInput = $('file');
const titleInput = $('title');
const categoryInput = $('category');
const descriptionInput = $('description');
const form = $('upload-form');
const submitButton = $('submit');
const tokenInput = $('token');
const tokenStatus = $('token-status');
const statusEl = $('status');
const listStatus = $('list-status');
const usageEl = $('usage');
const bar = $('bar');
const progressEl = $('progress');
const rowsEl = $('rows');
const emptyEl = $('empty');
const datalist = $('category-list');

let config = null;
let client = null;
let items = [];
let announced = {};

// This page is its own site now, at the root of its own address.
let libraryBase = 'https://blind-tech-hub.github.io/csr-resource-library/';

function setStatus(el, text, kind, link) {
  el.textContent = text;
  el.className = 'status' + (kind ? ` ${kind}` : '');
  if (link) {
    const anchor = document.createElement('a');
    anchor.href = link.href;
    anchor.textContent = link.text;
    el.appendChild(anchor);
    el.appendChild(document.createTextNode(link.after || ''));
  }
}

function setBar(percent) {
  bar.style.width = `${percent}%`;
  progressEl.value = percent;
  progressEl.textContent = `${percent} per cent`;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function newId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function publicHref(item) {
  return `${libraryBase}item/${encodeURIComponent(item.id)}.html`;
}

function categoriesOf(list) {
  return [...new Set(list.map((item) => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function pagesFor(list) {
  const categories = categoriesOf(list);
  const pages = { 'index.html': renderIndex({ items: list, categories, base: '' }) };
  for (const category of categories) {
    pages[`c/${slugify(category)}.html`] = renderCategory({
      items: list.filter((item) => item.category === category),
      category,
      categories,
      base: '../',
    });
  }
  return pages;
}

async function loadConfig() {
  const res = await fetch('config.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('config');
  config = await res.json();
  if (config.libraryUrl) libraryBase = config.libraryUrl.endsWith('/') ? config.libraryUrl : `${config.libraryUrl}/`;
  client = createClient({ owner: config.owner, repo: config.repo, branch: config.branch || 'main', token: getToken() });
}

function getToken() {
  try { return window.localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

function saveToken(value) {
  try { window.localStorage.setItem(TOKEN_KEY, value); return true; } catch { return false; }
}

function forgetToken() {
  try { window.localStorage.removeItem(TOKEN_KEY); return true; } catch { return false; }
}

function withToken() {
  const token = getToken();
  if (!token) return null;
  return createClient({ owner: config.owner, repo: config.repo, branch: config.branch || 'main', token });
}

async function verifyToken() {
  const active = withToken();
  if (!active) {
    setStatus(tokenStatus, 'No token saved in this browser yet. Paste one above and choose "Save on this device".', '');
    return false;
  }
  const me = await active.whoAmI();
  if (!me.ok) {
    setStatus(tokenStatus, me.status === 401
      ? 'GitHub refused the saved token. It may have been revoked. Paste a new one.'
      : `GitHub said: ${me.message}`, 'error');
    return false;
  }
  setStatus(tokenStatus, `Token accepted for ${me.login}. It is saved in this browser only.`, 'ok');
  return true;
}

function renderRows(list) {
  rowsEl.textContent = '';
  emptyEl.hidden = list.length > 0;
  list.forEach((item) => {
    const tr = document.createElement('tr');

    const titleCell = document.createElement('td');
    const link = el('a', item.title);
    link.href = publicHref(item);
    titleCell.appendChild(link);
    titleCell.appendChild(el('p', item.filename, 'meta'));
    if (item.category) titleCell.appendChild(el('p', item.category, 'meta'));
    tr.appendChild(titleCell);

    tr.appendChild(el('td', formatSize(item.size)));
    tr.appendChild(el('td', formatDate(item.uploadedAt)));

    const linkCell = document.createElement('td');
    const open = el('a', 'Open public page');
    open.href = publicHref(item);
    linkCell.appendChild(open);
    tr.appendChild(linkCell);

    const deleteCell = document.createElement('td');
    const button = el('button', 'Delete', 'danger');
    button.type = 'button';
    button.setAttribute('aria-label', `Delete ${item.title}`);
    button.addEventListener('click', () => removeItem(item, button));
    deleteCell.appendChild(button);
    tr.appendChild(deleteCell);

    rowsEl.appendChild(tr);
  });

  datalist.textContent = '';
  categoriesOf(list).forEach((name) => {
    const option = document.createElement('option');
    option.value = name;
    datalist.appendChild(option);
  });

  const total = list.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
  usageEl.textContent = list.length === 0
    ? 'Nothing in the library yet. GitHub refuses single files over 100 MB through its API.'
    : `The library holds ${list.length} ${list.length === 1 ? 'file' : 'files'}, ${formatSize(total)} in total. GitHub refuses single files over 100 MB through its API.`;
}

async function loadList() {
  if (!withToken()) {
    usageEl.textContent = 'Add a token above to see and manage the files.';
    return;
  }
  const result = await withToken().readIndex();
  if (!result.ok) {
    listStatus.textContent = `Could not read the file list: ${result.message}`;
    return;
  }
  items = result.items.slice().sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
  renderRows(items);
}

async function upload() {
  const file = fileInput.files && fileInput.files[0];
  if (!file) {
    setStatus(statusEl, 'Choose a file first.', 'error');
    fileInput.focus();
    return;
  }
  if (!withToken()) {
    setStatus(statusEl, 'Add your GitHub token above first, then upload.', 'error');
    tokenInput.focus();
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    setStatus(statusEl, `GitHub refuses files over 100 MB through its API. This file is ${formatSize(file.size)}. Nothing was uploaded.`, 'error');
    return;
  }

  const title = titleInput.value.trim() || file.name;
  const category = categoryInput.value.trim() || 'Uncategorised';
  const description = descriptionInput.value.trim();
  const id = newId();
  const item = {
    id,
    title,
    category,
    description,
    filename: file.name,
    size: file.size,
    contentType: file.type || 'application/octet-stream',
    uploadedAt: new Date().toISOString(),
  };

  const next = [item, ...items];
  const pages = pagesFor(next);

  submitButton.disabled = true;
  announced = {};
  setBar(5);
  setStatus(statusEl, `Upload started. Reading ${file.name}, ${formatSize(file.size)}.`, '');

  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    setBar(10);
    setStatus(statusEl, 'Sending the file to GitHub.', '');

    const result = await withToken().commit({
      message: `Add ${title}`,
      files: [
        { path: `files/${id}/${fileName(item)}`, encoding: 'base64', content: toBase64(bytes) },
        { path: 'items/index.json', content: `${JSON.stringify(next, null, 2)}\n` },
        { path: 'index.html', content: pages['index.html'] },
        { path: `item/${id}.html`, content: renderItem({ item, base: '../' }) },
        { path: `c/${slugify(category)}.html`, content: pages[`c/${slugify(category)}.html`] },
      ],
      onProgress: (loaded, total) => {
        const fraction = total ? loaded / total : 0;
        setBar(10 + Math.round(fraction * 75));
        [25, 50, 75].forEach((mark) => {
          const percent = Math.round(fraction * 100);
          if (percent >= mark && !announced[mark]) {
            announced[mark] = true;
            setStatus(statusEl, `Sending the file to GitHub. ${mark} per cent of ${formatSize(file.size)} sent.`, '');
          }
        });
      },
    });

    if (!result.ok) {
      setBar(0);
      submitButton.disabled = false;
      if (result.status === 401) {
        setStatus(statusEl, 'GitHub refused the token. Paste a working token above. Nothing was uploaded.', 'error');
      } else if (result.status === 403) {
        setStatus(statusEl, `GitHub refused the write: ${result.message}. The token may not have permission to write to this repository. Nothing was uploaded.`, 'error');
      } else {
        setStatus(statusEl, `GitHub refused the upload: ${result.message}. Nothing was saved.`, 'error');
      }
      return;
    }

    form.reset();
    form.reset();
    form.reset();
    setBar(100);
    setStatus(statusEl, 'Upload finished. ', 'ok', {
      href: publicHref(item),
      text: `${title} is in the library`,
      after: '. GitHub rebuilds the public pages in about a minute, then the link works for everyone.',
    });
    items = next;
    renderRows(items);
  } catch (err) {
    setBar(0);
    submitButton.disabled = false;
    setStatus(statusEl, `The upload did not finish: ${err && err.message ? err.message : err}. Nothing was saved.`, 'error');
    return;
  }
  submitButton.disabled = false;
}

const PENDING_KEY = 'csrPendingDeletes';

function readPending() {
  try { return JSON.parse(window.localStorage.getItem(PENDING_KEY) || '[]'); } catch { return []; }
}

function writePending(list) {
  try { window.localStorage.setItem(PENDING_KEY, JSON.stringify(list)); } catch {}
}

async function removeItem(item, button) {
  const sure = window.confirm(`Delete "${item.title}"?\n\nIt disappears from the library straight away. This cannot be undone.`);
  if (!sure) {
    listStatus.textContent = 'Nothing was deleted.';
    return;
  }
  button.disabled = true;
  const remaining = items.filter((other) => other.id !== item.id);
  const pages = pagesFor(remaining);
  const slug = slugify(item.category);
  const categoryLeft = remaining.some((other) => slugify(other.category) === slug);
  const files = [
    { path: 'items/index.json', content: `${JSON.stringify(remaining, null, 2)}\n` },
    { path: 'index.html', content: pages['index.html'] },
  ];
  if (categoryLeft) files.push({ path: `c/${slug}.html`, content: pages[`c/${slug}.html`] });
  const deletes = [`item/${item.id}.html`, `files/${item.id}/${fileName(item)}`];
  if (!categoryLeft) deletes.push(`c/${slug}.html`);

  // First commit: take it out of the library. This is the part that matters.
  const first = await withToken().commit({ message: `Remove ${item.title} from the library`, files });
  if (!first.ok) {
    button.disabled = false;
    listStatus.textContent = `The library entry could not be removed: ${first.message}. Nothing was changed.`;
    return;
  }
  items = remaining;
  renderRows(items);
  listStatus.textContent = `"${item.title}" is out of the library. Clearing up the file itself now.`;

  // Second commit: remove the file and its page.
  const second = await withToken().commit({ message: `Delete the file for ${item.title}`, files: [], deletes });
  if (second.ok) {
    listStatus.textContent = `Deleted "${item.title}". The public pages rebuild in about a minute.`;
    return;
  }
  const pending = readPending().filter((entry) => entry.id !== item.id);
  pending.push({ id: item.id, title: item.title, deletes });
  writePending(pending);
  listStatus.textContent = `"${item.title}" is out of the library, but its file is still in the repo. It will be cleared up the next time this page is opened.`;
}

async function runPendingCleanups() {
  const pending = readPending();
  if (!pending.length) return;
  const still = [];
  let cleaned = 0;
  for (const entry of pending) {
    const res = await withToken().commit({ message: `Clear up the file for ${entry.title}`, files: [], deletes: entry.deletes });
    if (res.ok) cleaned += 1;
    else still.push(entry);
  }
  writePending(still);
  if (cleaned) {
    listStatus.textContent = `Cleared up ${cleaned} file${cleaned === 1 ? '' : 's'} left over from earlier deletes.`;
  }
}

$('save-token').addEventListener('click', async () => {
  const value = tokenInput.value.trim();
  if (!value) {
    setStatus(tokenStatus, 'Paste a token first.', 'error');
    tokenInput.focus();
    return;
  }
  if (!saveToken(value)) {
    setStatus(tokenStatus, 'This browser would not let the token be saved. It will still work until you close the page.', 'error');
  }
  const ok = await verifyToken();
  if (ok) {
    tokenInput.value = '';
    loadList();
  }
});

$('forget-token').addEventListener('click', () => {
  forgetToken();
  tokenInput.value = '';
  rowsEl.textContent = '';
  usageEl.textContent = 'Token forgotten. Add one above to see the files again.';
  setStatus(tokenStatus, 'The token has been removed from this browser.', 'ok');
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files && fileInput.files[0];
  if (file && !titleInput.value) titleInput.value = file.name.replace(/\.[^.]+$/, '');
  if (file) setStatus(statusEl, `Ready to upload ${file.name}, ${formatSize(file.size)}.`, '');
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  upload();
});

form.addEventListener('reset', () => {
  announced = {};
  setBar(0);
  setStatus(statusEl, '', '');
});

(async () => {
  try {
    await loadConfig();
  } catch {
    setStatus(statusEl, 'Could not read config.json, so uploads cannot start. Reload the page.', 'error');
    return;
  }
  const ok = await verifyToken();
  if (ok) {
    await loadList();
    await runPendingCleanups();
  }
})();
