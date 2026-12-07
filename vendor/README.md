# Offline chat rendering dependencies

Only the browser distributions and their licenses are bundled. No install or build step is required at runtime.

- Marked 18.4.0: https://github.com/markedjs/marked — `marked.umd.js`, `marked.LICENSE` (MIT).
- DOMPurify 3.5.1: https://github.com/cure53/DOMPurify — `purify.min.js`, `DOMPurify.LICENSE` (Apache-2.0).

Downloaded as pinned npm tarballs with lifecycle scripts disabled on 2026-12-07. Markdown output is always sanitized with an explicit tag/attribute allowlist before insertion. Image loading is not enabled by this renderer.
