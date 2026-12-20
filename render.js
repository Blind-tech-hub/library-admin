// HTML for the GitHub Pages site. Pure functions, no DOM and no Node APIs, so the
// same code runs in the browser (when the uploader rebuilds pages) and in Node
// (when the first build is written). Links are relative so the site works at
// https://<user>.github.io/<repo>/ without knowing the address in advance.

export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

export function formatDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'uncategorised';
}

export function fileName(item) {
  return String(item.filename || 'file').replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, '-');
}

// base is '' at the site root and '../' one folder down.
export function downloadHref(item, base) {
  return `${base}files/${item.id}/${encodeURIComponent(fileName(item))}`;
}

function shell({ title, body, base = '', description = '', isAdmin = false }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
${isAdmin ? '<meta name="robots" content="noindex">' : ''}
<link rel="stylesheet" href="${base}style.css">
</head>
<body>
<a class="skip-link" href="#main">Skip to main content</a>
<header class="site-header">
<p class="site-name">CSR Resource Library</p>
<nav aria-label="Main">
<ul class="nav">
<li><a href="${base}index.html">All files</a></li>
<li><a href="${base}admin/">Upload a file</a></li>
<li><a href="https://t.me/CSRResourcesbot" rel="noopener">Telegram: @CSRResourcesbot</a></li>
</ul>
</nav>
</header>
<main id="main" tabindex="-1">
${body}
</main>
<footer class="site-footer">
<p>Everyone can download these files. The same files are sent by the <a href="https://t.me/CSRResourcesbot" rel="noopener">CSR Resources Telegram bot</a>.</p>
</footer>
<script src="${base}library.js" defer></script>
</body>
</html>`;
}

function itemSummary(item, base) {
  const search = [item.title, item.description, item.category, item.filename].join(' ').toLowerCase();
  return `<li class="item" data-category="${esc(item.category || 'Uncategorised')}" data-search="${esc(search)}">
<h3><a href="${base}item/${encodeURIComponent(item.id)}.html">${esc(item.title)}</a></h3>
<p class="meta"><span class="category">${esc(item.category || 'Uncategorised')}</span> &middot; ${esc(formatSize(item.size))} &middot; <time datetime="${esc(item.uploadedAt)}">${esc(formatDate(item.uploadedAt))}</time></p>
${item.description ? `<p class="snippet">${esc(item.description)}</p>` : ''}
<p class="actions"><a href="${esc(downloadHref(item, base))}" download>Download ${esc(item.filename)}</a> <span class="size">(${esc(formatSize(item.size))})</span></p>
</li>`;
}

function itemList(items, base) {
  return `<ul class="items" id="items">
${items.map((item) => itemSummary(item, base)).join('\n')}
</ul>`;
}

function categoryLinks(categories, base) {
  if (!categories.length) return '';
  return `<nav class="categories" aria-label="Filter by category">
<h2 class="categories-heading">Browse by category</h2>
<ul class="category-list">
<li><a href="${base}index.html">All categories</a></li>
${categories.map((c) => `<li><a href="${base}c/${slugify(c)}.html">${esc(c)}</a></li>`).join('\n')}
</ul>
</nav>`;
}

export function renderIndex({ items, categories, base = '' }) {
  const count = items.length;
  const body = `<h1>All files</h1>
<p class="lede">Free resources for CSR teams. Search below, or pick a category.</p>
<div class="filters">
<div class="field">
<label for="q">Search by title or description</label>
<input type="search" id="q" name="q" autocomplete="off" aria-describedby="search-help">
<p id="search-help" class="meta">Results narrow as you type.</p>
</div>
<div class="field">
<label for="category">Category</label>
<select id="category" name="category">
<option value="">All categories</option>
${categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('\n')}
</select>
</div>
</div>
<noscript>
<p class="empty">Search and the category menu need JavaScript. Every file is listed below, and each category also has its own page, linked under "Browse by category".</p>
</noscript>
<p id="status" role="status" aria-live="polite" class="status"></p>
<h2 id="count">${count} ${count === 1 ? 'file' : 'files'}</h2>
${count === 0
    ? '<p class="empty">No files have been uploaded yet.</p>'
    : itemList(items, base)}
<p class="empty" id="no-match" hidden>No files match your search. Try a shorter word.</p>
${categoryLinks(categories, base)}
`;
  return shell({ title: 'CSR Resource Library', body, base, description: 'Free CSR resources to download.' });
}

export function renderCategory({ items, category, categories, base = '' }) {
  const count = items.length;
  const body = `<h1>${esc(category)}</h1>
<p class="lede">${count} ${count === 1 ? 'file' : 'files'} in this category. <a href="${base}index.html">See all files</a>.</p>
<div class="filters">
<div class="field">
<label for="q">Search in this category</label>
<input type="search" id="q" name="q" autocomplete="off">
</div>
</div>
<noscript>
<p class="empty">Search needs JavaScript. Every file in this category is listed below.</p>
</noscript>
<p id="status" role="status" aria-live="polite" class="status"></p>
<h2 id="count">${count} ${count === 1 ? 'file' : 'files'}</h2>
${count === 0 ? '<p class="empty">No files in this category.</p>' : itemList(items, base)}
<p class="empty" id="no-match" hidden>No files match your search. Try a shorter word.</p>
${categoryLinks(categories, base)}
`;
  return shell({ title: `${category} - CSR Resource Library`, body, base });
}

export function renderItem({ item, base = '' }) {
  const body = `<article class="single">
<h1>${esc(item.title)}</h1>
<dl class="details">
<dt>Category</dt><dd><a href="${base}c/${slugify(item.category)}.html">${esc(item.category || 'Uncategorised')}</a></dd>
<dt>File name</dt><dd>${esc(item.filename)}</dd>
<dt>Size</dt><dd>${esc(formatSize(item.size))}</dd>
<dt>Uploaded</dt><dd><time datetime="${esc(item.uploadedAt)}">${esc(formatDate(item.uploadedAt))}</time></dd>
</dl>
${item.description ? `<h2>About this file</h2>\n<p>${esc(item.description)}</p>` : ''}
<p class="download"><a class="button" href="${esc(downloadHref(item, base))}" download>Download ${esc(item.filename)}</a></p>
<p><a href="${base}index.html">Back to all files</a></p>
</article>`;
  return shell({ title: `${item.title} - CSR Resource Library`, body, base, description: item.description || '' });
}

export function renderNotFound({ base = '' }) {
  const body = `<h1>That page is not here</h1>
<p>The file may have been deleted, or the address may be wrong.</p>
<p><a href="${base}index.html">Back to all files</a></p>`;
  return shell({ title: 'Not found - CSR Resource Library', body, base });
}
