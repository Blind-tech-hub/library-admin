// Talks to the GitHub REST API straight from the browser, with the token the
// person pasted in. Nothing here is secret: the token is never written into the
// repo, never sent anywhere except api.github.com.
const API = 'https://api.github.com';

export function toBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function fromBase64(text) {
  const binary = atob(String(text || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { ...headers(token), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: res.ok, status: res.status, data };
}

function postJsonWithProgress(url, body, token, onProgress) {
  if (typeof XMLHttpRequest === 'undefined') {
    return api(url.replace(API, ''), { method: 'POST', token, body });
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    const h = headers(token);
    Object.keys(h).forEach((key) => xhr.setRequestHeader(key, h[key]));
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded, event.total);
    };
    xhr.onload = () => {
      let data = null;
      try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { data = xhr.responseText; }
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data });
    };
    xhr.onerror = () => reject(new Error('network'));
    xhr.send(JSON.stringify(body));
  });
}

export function createClient({ owner, repo, branch = 'main', token }) {
  const base = `/repos/${owner}/${repo}`;
  // Remember the commit we just made, so the next write does not have to read
  // the branch back from GitHub, which can lag by a few seconds after a write.
  let known = null;

  return {
    owner,
    repo,
    branch,

    async whoAmI() {
      const res = await api('/user', { token });
      if (res.status === 401) return { ok: false, status: 401, message: 'GitHub refused that token.' };
      if (!res.ok) return { ok: false, status: res.status, message: (res.data && res.data.message) || 'GitHub did not answer.' };
      return { ok: true, login: res.data.login };
    },

    async readIndex() {
      const res = await api(`${base}/contents/items/index.json?ref=${branch}`, { token });
      if (res.status === 404) return { ok: true, items: [] };
      if (!res.ok) {
        return { ok: false, status: res.status, message: (res.data && res.data.message) || 'Could not read the file list.' };
      }
      try {
        const bytes = fromBase64(res.data.content);
        const parsed = JSON.parse(new TextDecoder().decode(bytes));
        return { ok: true, items: Array.isArray(parsed) ? parsed : [] };
      } catch (err) {
        return { ok: false, status: 500, message: 'The file list in the repo could not be read.' };
      }
    },

    // One commit for everything: the file, the record, and the rebuilt pages.
    // Retries once if someone else committed at the same moment.
    async commit({ files, deletes = [], message, onProgress }) {
      let lastError = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
        let headSha;
        let baseTree;
        if (attempt === 0 && known) {
          headSha = known.sha;
          baseTree = known.tree;
        } else {
          const head = await api(`${base}/git/ref/heads/${branch}`, { token });
          if (!head.ok) {
            return { ok: false, status: head.status, message: (head.data && head.data.message) || 'Could not read the branch.' };
          }
          headSha = head.data.object.sha;
          const parent = await api(`${base}/git/commits/${headSha}`, { token });
          if (!parent.ok) {
            return { ok: false, status: parent.status, message: 'Could not read the last commit.' };
          }
          baseTree = parent.data.tree.sha;
        }
        const treeEntries = [];
        for (const file of files) {
          let blob;
          if (file.encoding === 'base64') {
            blob = await postJsonWithProgress(
              `${API}${base}/git/blobs`,
              { content: file.content, encoding: 'base64' },
              token,
              onProgress,
            );
          } else {
            blob = await api(`${base}/git/blobs`, {
              method: 'POST', token, body: { content: file.content, encoding: 'utf-8' },
            });
          }
          if (!blob.ok) {
            return {
              ok: false,
              status: blob.status,
              message: (blob.data && blob.data.message) || 'GitHub refused to store the file.',
            };
          }
          treeEntries.push({ path: file.path, mode: '100644', type: 'blob', sha: blob.data.sha });
        }
        for (const path of deletes) {
          treeEntries.push({ path, mode: '100644', type: 'blob', sha: null });
        }
        const tree = await api(`${base}/git/trees`, {
          method: 'POST', token, body: { base_tree: baseTree, tree: treeEntries },
        });
        if (!tree.ok) {
          lastError = { ok: false, status: tree.status, message: (tree.data && tree.data.message) || 'Could not build the commit.' };
          if (tree.status >= 500 || tree.status === 422) continue;
          return lastError;
        }
        const commit = await api(`${base}/git/commits`, {
          method: 'POST', token, body: { message, tree: tree.data.sha, parents: [headSha] },
        });
        if (!commit.ok) {
          lastError = { ok: false, status: commit.status, message: (commit.data && commit.data.message) || 'Could not create the commit.' };
          if (commit.status >= 500 || commit.status === 422) continue;
          return lastError;
        }
        const moved = await api(`${base}/git/refs/heads/${branch}`, {
          method: 'PATCH', token, body: { sha: commit.data.sha },
        });
        if (moved.ok) {
          known = { sha: commit.data.sha, tree: tree.data.sha };
          return { ok: true, sha: commit.data.sha };
        }
        known = null;
        lastError = { ok: false, status: moved.status, message: (moved.data && moved.data.message) || 'Could not update the branch.' };
        if (moved.status !== 409 && moved.status !== 422 && moved.status < 500) return lastError;
      }
      return lastError || { ok: false, status: 500, message: 'The upload did not go through.' };
    },
  };
}
