# CSR library admin

The uploader for the CSR resource library, as its own site: https://blind-tech-hub.github.io/library-admin/

It writes to the `Blind-tech-hub/csr-resource-library` repository through the GitHub API, with a token the person pastes once and this browser keeps. No password, no server, no size cap of its own.

- `index.html` - the page: instructions, token, upload form, progress, file list with delete.
- `admin.js` - the browser logic: one commit per upload or delete, including the rebuilt library pages.
- `github.js` - the GitHub API calls.
- `render.js` - builds the library HTML that goes into the commit.
- `config.json` - which repo it writes to, and where the public library lives.

`config.json` is the only thing to change if the library ever moves.
