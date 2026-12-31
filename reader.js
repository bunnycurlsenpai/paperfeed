'use strict';
/* In-app reading: Europe PMC full text drawn as a normal page, or a PDF drawn with PDF.js. */
const Reader = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const web = u => /^https?:\/\//i.test(u || '') ? u : '';
  const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/';
  const grab = (u, ms = 25000) => fetch(u, { signal: AbortSignal.timeout(ms) });

  async function record(p) {                          // Europe PMC's record: abstract, and whether full text is open
    const x = p.externalIds || {}, q = x.DOI ? `DOI:"${x.DOI.replace(/"/g, '')}"` : x.PubMed ? `EXT_ID:${x.PubMed} AND SRC:MED` : x.PubMedCentral ? `PMCID:PMC${String(x.PubMedCentral).replace(/\D/g, '')}` : '';
    if (!q) return null;
    const r = await grab(EPMC + 'search?format=json&resultType=core&query=' + encodeURIComponent(q), 12000); if (!r.ok) return null;
    const l = (await r.json()).resultList?.result || []; return l.find(y => y.isOpenAccess === 'Y') || l[0] || null;
  }

  /* ----- article XML to safe HTML: every tag below is written by us, all text is escaped ----- */
  function article(xml, pmc) {
    const doc = new DOMParser().parseFromString(xml.replace(/<!DOCTYPE[^>\[]*(\[[^\]]*\])?[^>]*>/, ''), 'text/xml'), body = doc.querySelector('article > body');
    if (!body || doc.querySelector('parsererror')) return null;
    const refs = {};
    doc.querySelectorAll('ref').forEach(r => {
      const c = r.querySelector('element-citation,mixed-citation,citation') || r, g = s => c.querySelector(s)?.textContent.trim() || '';
      const who = [...c.querySelectorAll('name,string-name')].map(n => n.querySelector('surname')?.textContent).filter(Boolean);
      const t = g('article-title'); const doi = c.querySelector('pub-id[pub-id-type=doi]')?.textContent.trim() || '';
      refs[r.id] = { t: t ? `${who.slice(0, 3).join(', ')}${who.length > 3 ? ' and others' : ''} (${g('year')}). ${t}. ${g('source')}` : c.textContent.replace(/\s+/g, ' ').trim(), doi };
    });
    const kids = (n, l) => [...n.childNodes].map(c => go(c, l)).join('');
    const pick = (n, s) => [...n.children].find(c => c.localName === s);
    // Europe PMC does not let other sites show its figure files, so link to the article instead.
    const img = n => n.closest('disp-formula,inline-formula') || n.localName === 'inline-graphic' ? '[formula shown in original]' : n.getAttribute('content-type') === 'thumb' || !pmc ? '' : `<a class="fig" href="https://europepmc.org/article/PMC/${esc(pmc)}" target="_blank" rel="noopener">View this figure in the original</a>`;
    const math = n => n.nodeType === 3 ? esc(n.data) : n.nodeType !== 1 || !/^m[a-z]+$/.test(n.localName) ? (n.localName === 'semantics' && n.firstElementChild ? math(n.firstElementChild) : '') : `<${n.localName}>${[...n.childNodes].map(math).join('')}</${n.localName}>`;
    const same = { italic: 'i', bold: 'b', sup: 'sup', sub: 'sub', underline: 'u', monospace: 'code', thead: 'thead', tbody: 'tbody', tr: 'tr', 'list-item': 'li', break: 'br' };
    function go(n, l = 2) {
      if (n.nodeType === 3) return esc(n.data); if (n.nodeType !== 1) return '';
      const k = n.localName;
      if (k === 'br' || k === 'break') return '<br>';
      if (same[k]) return `<${same[k]}>${kids(n, l)}</${same[k]}>`;
      switch (k) {
        case 'sec': return kids(n, l + 1);
        case 'title': return `<h${Math.min(l, 4)}>${kids(n, l)}</h${Math.min(l, 4)}>`;
        case 'p': return `<div class="jp">${kids(n, l)}</div>`;
        case 'list': return `<ul>${kids(n, l)}</ul>`;
        case 'xref': return n.getAttribute('ref-type') === 'bibr' ? `<button class="cite" data-a="cited" data-r="${esc((n.getAttribute('rid') || '').split(/\s+/)[0])}">${kids(n, l)}</button>` : kids(n, l);
        case 'ext-link': case 'uri': { const u = web(n.getAttribute('xlink:href')); return u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${kids(n, l)}</a>` : kids(n, l); }
        case 'fig': case 'table-wrap': {
          const cap = pick(n, 'caption'), lab = pick(n, 'label');
          return `<figure>${[...n.children].filter(c => !['label', 'caption', 'object-id'].includes(c.localName)).map(c => go(c, l)).join('')}<figcaption>${lab ? `<b>${esc(lab.textContent)}</b> ` : ''}${cap ? [...cap.children].map(c => c.localName === 'title' ? `<b>${kids(c, l)}</b> ` : kids(c, l) + ' ').join('') : ''}</figcaption></figure>`;
        }
        case 'table': return `<div class="scroll"><table>${kids(n, l)}</table></div>`;
        case 'td': case 'th': return `<${k}${['colspan', 'rowspan'].map(a => /^\d{1,3}$/.test(n.getAttribute(a) || '') ? ` ${a}="${n.getAttribute(a)}"` : '').join('')}>${kids(n, l)}</${k}>`;
        case 'graphic': case 'inline-graphic': return img(n);
        case 'math': return `<math${n.closest('disp-formula') ? ' display="block"' : ''}>${[...n.childNodes].map(math).join('')}</math>`;
        case 'alternatives': { const c = pick(n, 'math') || pick(n, 'table') || n.querySelector('math') || n.children[0]; return c ? go(c, l) : ''; }
        case 'disp-formula': return `<div class="scroll eq">${kids(n, l)}</div>`;
        case 'tex-math': case 'object-id': case 'supplementary-material': case 'media': case 'col': case 'colgroup': case 'processing-meta': return '';
        case 'boxed-text': case 'disp-quote': return `<blockquote>${kids(n, l)}</blockquote>`;
        default: return kids(n, l);
      }
    }
    const list = Object.values(refs);
    return { refs, html: kids(body, 1) + (list.length ? `<h2>References</h2><ol class="refs">${list.map(r => `<li>${esc(r.t)}${r.doi ? ` <a href="https://doi.org/${esc(encodeURI(r.doi))}" target="_blank" rel="noopener">Link</a>` : ''}</li>`).join('')}</ol>` : '') };
  }

  async function bytes(url, tick, relay) {
    const r = relay ? await fetch(`${relay.url}?url=${encodeURIComponent(url)}`, { headers: { 'X-Relay-Key': relay.key }, signal: AbortSignal.timeout(90000) }) : await grab(url, 90000);
    if (!r.ok) throw Object.assign(new Error('not available'), { locked: relay && r.status === 401 });
    const total = +r.headers.get('content-length') || 0, rd = r.body.getReader(), parts = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; if (n > 12e7) throw new Error('too large'); tick?.(total ? `${Math.min(99, Math.round(n / total * 100))}%` : `${(n / 1e6).toFixed(1)} MB`); }
    const b = new Uint8Array(n); let o = 0; for (const p of parts) { b.set(p, o); o += p.length; }
    if (!new TextDecoder('latin1').decode(b.subarray(0, 1024)).includes('%PDF')) throw new Error('not a PDF'); return b;
  }

  // Other free copies of the same paper, such as one in a university repository.
  async function copies(p) {
    const doi = p.externalIds?.DOI; if (!doi) return [];
    try {
      const r = await grab(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?select=best_oa_location,locations`, 9000); if (!r.ok) return [];
      const j = await r.json(), l = [j.best_oa_location, ...(j.locations || [])].filter(x => x?.is_oa); return [...l.map(x => x.pdf_url), ...l.map(x => x.landing_page_url)].filter(Boolean);
    } catch { return []; }
  }
  // The PDF itself, for saving a paper that is shown as an article.
  async function file(p, tick, relay) {
    const x = p.externalIds || {}, u = web(p.openAccessPdf?.url), list = [x.ArXiv && 'https://arxiv.org/pdf/' + encodeURI(x.ArXiv), u].filter(Boolean).map(a => [a]);
    if (relay) for (const c of [u, ...await copies(p)].filter(web)) list.push([c, relay]);
    const tried = new Set();
    for (const [a, r] of list) { const s = a.replace(/^http:/i, 'https:'), k = s + !!r; if (tried.has(k)) continue; if (tried.size > 6) break; tried.add(k); try { return await bytes(s, tick, r); } catch { /* next copy */ } }
    return null;
  }
  /* Finds readable full text for a paper: {html,refs} or {pdf} or null. */
  const recent = new Map();                            // articles already opened, so reopening is instant
  async function find(p, tick, relay) {
    if (recent.has(p.paperId)) return recent.get(p.paperId);
    const x = p.externalIds || {}, tryPdf = async u => { try { return { pdf: await bytes(u, tick) }; } catch { return null; } };
    let rec = null; const own = x.PubMedCentral ? 'PMC' + String(x.PubMedCentral).replace(/\D/g, '') : '';
    if (!own) try { rec = await record(p); } catch { /* next source */ }
    const pmc = own || rec?.pmcid || '';
    let slow = false;
    const text = (async () => {
      for (const id of [pmc, rec?.source === 'PPR' ? rec.id : ''].filter(Boolean)) {
        try { const r = await grab(EPMC + encodeURIComponent(id) + '/fullTextXML', 45000); if (r.ok) { const a = article(await r.text(), pmc); if (a) { if (recent.size > 7) recent.delete(recent.keys().next().value); recent.set(p.paperId, a); return a; } } else if (r.status >= 500 || r.status === 429) slow = true; } catch { slow = true; }
      }
      return null;
    })();
    // Europe PMC can take half a minute; after a few seconds, look for a PDF as well.
    const first = await Promise.race([text, new Promise(r => setTimeout(r, 8000))]); if (first) return first;
    if (x.ArXiv) { const r = await tryPdf('https://arxiv.org/pdf/' + encodeURI(x.ArXiv)); if (r) return r; }
    const u = web(p.openAccessPdf?.url).replace(/^http:/i, 'https:'); let locked = false;
    if (!relay) { if (u) { const r = await tryPdf(u); if (r) return r; } }
    else {
      const seen = new Set([u, ...await copies(p)].filter(web).map(x => x.replace(/^http:/i, 'https:')));
      for (const c of [...seen].slice(0, 5)) { if (recent.has(p.paperId)) break; try { return { pdf: await bytes(c, tick, relay) }; } catch (e) { if (e.locked) { locked = true; break; } } }
    }
    return await text || (locked ? { locked } : slow ? { slow } : null);
  }

  /* ----- PDF pages, drawn only near the screen so long papers do not exhaust the phone ----- */
  async function pdf(data, box, root, zoom) {
    const lib = await import('./pdfjs/pdf.min.mjs'); lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs/pdf.worker.min.mjs', document.baseURI).href;
    const doc = await lib.getDocument({ data, isEvalSupported: false }).promise, v1 = (await doc.getPage(1)).getViewport({ scale: 1 });
    let z = zoom || 1, dead = false; const live = new Map();
    box.innerHTML = `<div class="pages">${Array.from({ length: doc.numPages }, (_, i) => `<div class="pg" data-n="${i + 1}" style="aspect-ratio:${v1.width}/${v1.height}"></div>`).join('')}</div>`;
    const wrap = box.firstElementChild, size = () => { wrap.style.width = z * 100 + '%'; };
    async function draw(el) {
      const me = {}; live.set(el, me);
      try {
        const page = await doc.getPage(+el.dataset.n); if (dead || live.get(el) !== me) return;
        const b = page.getViewport({ scale: 1 }), w = el.clientWidth; el.style.aspectRatio = `${b.width}/${b.height}`;
        const s = Math.min(w * Math.min(devicePixelRatio || 1, 3) / b.width, Math.sqrt(9e6 / (b.width * b.height))), vp = page.getViewport({ scale: s });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; me.task = page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }); await me.task.promise;
        if (dead || live.get(el) !== me) { c.width = 0; return; } el.replaceChildren(c);
      } catch { /* cancelled while scrolling */ }
    }
    function drop(el) { live.get(el)?.task?.cancel(); live.delete(el); const c = el.querySelector('canvas'); if (c) c.width = 0; el.replaceChildren(); }
    const io = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? live.has(e.target) || draw(e.target) : live.has(e.target) && drop(e.target)), { root, rootMargin: '900px 0px' });
    size(); wrap.querySelectorAll('.pg').forEach(e => io.observe(e));
    return { pages: doc.numPages, zoom(d) { z = Math.max(1, Math.min(4, z + d * .5)); size(); [...live.keys()].forEach(drop); io.disconnect(); wrap.querySelectorAll('.pg').forEach(e => io.observe(e)); return z; }, close() { dead = true; io.disconnect(); [...live.keys()].forEach(drop); doc.loadingTask?.destroy(); } };
  }
  return { record, article, find, file, pdf };
})();
