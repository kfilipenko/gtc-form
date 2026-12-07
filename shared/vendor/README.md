# Chat UI Dependencies

Locally served upstream distributions, fetched from the npm registry on
2026-10-19 with `npm pack --ignore-scripts`. No third-party CDN request is made
from a conversation. Original licenses are retained in each package directory.

- Marked 18.1.1: `lib/marked.esm.js`, Markdown parsing only.
- DOMPurify 3.4.17: `dist/purify.es.mjs`, copied as `purify.es.js` for the existing
  static JavaScript MIME mapping. An explicit HTML/attribute allowlist excludes
  images, active content and remote trackers.
- Lucide 1.59.0: `dist/umd/lucide.min.js`, standard tool-button icons.

These files are upstream artifacts, not hand-edited application code. The
release manifest hashes the installed bytes. Source maps are not deployed.
