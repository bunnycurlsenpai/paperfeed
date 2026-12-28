# Paperfeed

A daily, scrollable feed of research papers from Semantic Scholar. Plain web page: no build step, no server.

- `index.html`, `style.css`, `app.js`: the app.
- `taste.js`: learns your interests and ranks the feed, in the browser only.
- `reader.js`: in-app full text (Europe PMC) and PDFs (arXiv, or a file you choose).
- `relay.html`, `relay-worker.js`: optional PDF relay for the reader's own Cloudflare account. The password is added when the code is copied and never stored here.
- Ask a question: finds papers by meaning (OpenAlex), and sorts them with AI when the relay has it switched on.
- `digest/`: how the weekly digest is made. `digests/`: the published digests.
- `pdfjs/`: Mozilla's PDF.js 5.4.296 (Apache 2.0), unmodified.
- After changing a script or stylesheet, raise its `?v=` number in `index.html`.
- `manifest.json`, `icon-*.png`: name and icon for the iPhone Home Screen.

Topics, library, notes and the optional Semantic Scholar key are stored only in the reader's browser, never in this repository.

To host it: repository Settings > Pages > Deploy from a branch > `main`, folder `/ (root)`.
