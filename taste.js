'use strict';
/* Learns which words, phrases and authors you respond to, and scores papers by them. Everything stays in this browser. */
const Taste = (() => {
  const KEY = 'paperfeed.taste.v1';
  const STOP = new Set(('the and for with that this from are was were been has have had its their our your they them these those which who whom whose what when where while how why not but nor can could may might will would shall should must than then thus also such both each other another more most many much some any all few less least very between among within without into onto over under about above below after before during through against across per via using used use uses based upon there here being does did done one two three four five first second third new novel however therefore whether although because since only same different various several well high higher low lower large small show shows showed shown showing find finds found finding findings suggest suggests suggested demonstrate demonstrated report reported reports present presents presented propose proposed provide provides provided investigate investigated examine examined explore explored study studies studied paper papers article research researchers result results method methods approach approaches analysis analyses data effect effects significant significantly increase increased decrease decreased compared comparison associated association related relationship role important importance potential current recent recently previous previously review reviewed literature work aim aims objective objectives background conclusion conclusions conclusion purpose introduction discussion including include includes included respectively total mean group groups patients participants sample samples level levels rate rates test tests model models performance problem problems system systems process understanding evidence development impact factors factor number type types case cases order year years time state further overall abstract copyright rights reserved doi http https').split(' '));
  const empty = () => ({ n: 0, df: {}, terms: {}, auth: {}, sig: {}, act: {}, mute: {}, day: 0 });
  const obj = o => o && typeof o === 'object' && !Array.isArray(o);
  const fit = o => { const e = empty(); if (obj(o)) for (const k in e) if (typeof o[k] === typeof e[k] && (typeof e[k] !== 'object' || obj(o[k]))) e[k] = o[k]; for (const t in e.terms) if (!Array.isArray(e.terms[t])) delete e.terms[t]; return e; };
  let T; try { T = fit(JSON.parse(localStorage.getItem(KEY))); } catch { T = empty(); }
  const day = Math.floor(Date.now() / 864e5);
  if (T.day && day > T.day) { const f = .99 ** (day - T.day); for (const t in T.terms) T.terms[t][0] *= f; }   // old interests fade slowly
  T.day = day;
  let timer;
  const store = () => { clearTimeout(timer); timer = setTimeout(flush, 400); };
  function trim(o, max, val) { const k = Object.keys(o); if (k.length <= max * 1.3) return o; return Object.fromEntries(k.map(x => [x, o[x]]).sort((a, b) => val(b[1]) - val(a[1])).slice(0, max)); }
  function flush() { clearTimeout(timer); T.df = trim(T.df, 9000, x => x); T.terms = trim(T.terms, 6000, x => Math.abs(x[0])); try { localStorage.setItem(KEY, JSON.stringify(T)); } catch { /* the feed still works unranked */ } }
  addEventListener('pagehide', flush);

  const stem = w => /(ss|us|is|ics|ies)$/.test(w) || w.length < 5 ? w : w.replace(/s$/, '');
  const memo = new Map();
  function vec(p) {
    const key = p.paperId + (p.abstract ? '+' : '-'); if (p.paperId && memo.has(key)) return memo.get(key);
    const v = new Map(), add = (t, w) => v.set(t, (v.get(t) || 0) + w);
    for (const [text, w] of [[p.title, 3], [p.abstract, 1]]) {
      let prev = '';
      for (const raw of String(text || '').toLowerCase().split(/[^\p{L}\p{N}-]+/u)) {
        const x = raw.replace(/^-+|-+$/g, '');
        if (x.length < 3 || STOP.has(x) || /^\d/.test(x)) { prev = ''; continue; }
        const s = stem(x); add(s, w); if (prev) add(prev + ' ' + s, w * 1.3); prev = s;
      }
    }
    let n = 0; for (const [t, w] of v) { const l = 1 + Math.log(w); v.set(t, l); n += l * l; } n = Math.sqrt(n) || 1; for (const [t, w] of v) v.set(t, w / n);
    if (p.paperId) { if (memo.size > 1500) memo.clear(); memo.set(key, v); }
    return v;
  }
  const idf = t => Math.max(.1, Math.log((T.n + 20) / ((T.df[t] || 0) + 1)));
  const get = (o, k) => Object.hasOwn(o, k) ? o[k] : undefined;
  let norm = 0;
  const reNorm = () => { let n = 0; for (const t in T.terms) n += (T.terms[t][0] * idf(t)) ** 2; norm = Math.sqrt(n) || 1; };

  function set(id, p, target) {                       // target: how interested, from -3 to 4
    const old = get(T.sig, id) || 0; if (old === target) return;
    const d = target - old, up = (target > 0) - (old > 0);
    for (const [t, w] of vec(p)) { const e = get(T.terms, t) || [0, 0]; e[0] += d * w; e[1] += up; T.terms[t] = e; }
    for (const a of p.authors || []) if (a.authorId) T.auth[a.authorId] = (get(T.auth, a.authorId) || 0) + d;
    delete T.sig[id]; if (target) T.sig[id] = target; norm = 0; store();
  }
  function met(list) { for (const p of list) { if (!p.title) continue; T.n++; for (const t of vec(p).keys()) T.df[t] = (get(T.df, t) || 0) + 1; } norm = 0; store(); }
  function score(p) {
    if (!norm) reNorm(); let s = 0; const hits = [];
    for (const [t, w] of vec(p)) { const e = get(T.terms, t); if (!e || get(T.mute, t)) continue; const c = w * idf(t) ** 2 * e[0]; s += c; if (c > 0 && e[1] > 0) hits.push([t, c]); }
    s /= norm * 5;
    for (const a of p.authors || []) s += .02 * Math.max(-5, Math.min(5, get(T.auth, a.authorId) || 0));
    return { s, hits: hits.sort((a, b) => b[1] - a[1]).map(h => h[0]) };
  }
  const distinct = l => l.filter((t, i) => !l.slice(0, i).some(u => u.includes(t) || t.includes(u)));
  return {
    set, met, score, flush,
    act(id, bit) { T.act[id] = (get(T.act, id) || 0) | bit; store(); }, acts: id => get(T.act, id) || 0,
    count: () => Object.keys(T.sig).length, ready: () => Object.values(T.sig).filter(x => x > 0).length >= 3,
    liked: () => Object.keys(T.sig).filter(k => T.sig[k] > 0 && !k.startsWith('bib:')), known: id => !!get(T.sig, id),
    why: p => { const r = score(p); return r.s > .06 ? distinct(r.hits.slice(0, 8)).slice(0, 2) : []; },
    top: n => distinct(Object.keys(T.terms).filter(t => T.terms[t][0] > 0 && T.terms[t][1] > 1 && !T.mute[t]).sort((a, b) => T.terms[b][0] * idf(b) * (b.includes(' ') ? 1.5 : 1) - T.terms[a][0] * idf(a) * (a.includes(' ') ? 1.5 : 1)).slice(0, n * 4)).slice(0, n),
    mute(t) { T.mute[t] = 1; store(); }, reset() { const { n, df } = T; T = empty(); T.n = n; T.df = df; T.day = day; norm = 0; flush(); },
    dump: () => T, load(o) { T = fit(o); norm = 0; flush(); }
  };
})();
