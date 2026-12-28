// Paperfeed relay: fetches free PDFs so Paperfeed can show them. Runs on your own Cloudflare account.
// It only answers requests that carry your password, and only ever passes back PDF files.
const PASSWORD = "__PASSWORD__";
const APP = "https://bunnycurlsenpai.github.io";
const MAX = 80 * 1024 * 1024;

const cors = { "Access-Control-Allow-Origin": APP, "Access-Control-Allow-Headers": "X-Relay-Key", "Access-Control-Expose-Headers": "Content-Length", "Vary": "Origin" };
const say = (status, message) => new Response(JSON.stringify({ message }), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Public web addresses only: no IP addresses, local names, logins or unusual ports.
function publicUrl(text, base) {
  let u; try { u = new URL(text, base); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return null;
  if (!/^([a-z0-9_-]+\.)+[a-z][a-z0-9-]+$/i.test(u.hostname) || /\.(local|internal|localhost|workers\.dev)$/i.test(u.hostname)) return null;
  return u;
}
async function get(url) {
  for (let hop = 0; hop < 8; hop++) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 25000);   // for the first reply only, not the download
    const r = await fetch(url, { redirect: "manual", signal: stop.signal, headers: { "Accept": "application/pdf,text/html;q=0.8,*/*;q=0.5", "User-Agent": "Paperfeed/1.0 (personal paper reader)" } }).finally(() => clearTimeout(timer));
    const to = r.status >= 300 && r.status < 400 && r.headers.get("Location"); if (!to) return { r, url };
    await r.body?.cancel(); url = publicUrl(to, url); if (!url) return {};
  }
  return {};
}
// Read just enough to tell what the file is, then hand back the whole stream.
async function peek(r, want) {
  const reader = r.body.getReader(), parts = []; let size = 0, done = false;
  while (size < want && !done) { const x = await reader.read(); done = x.done; if (x.value) { parts.push(x.value); size += x.value.length; } }
  const head = new Uint8Array(size); let at = 0; for (const p of parts) { head.set(p, at); at += p.length; }
  return { head, reader, done };
}
const latin = b => new TextDecoder("latin1").decode(b);

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    const q = new URL(request.url).searchParams;
    if (request.method !== "GET") return say(405, "Not supported.");
    if (!q.has("url") && !q.has("test")) return new Response("Your Paperfeed relay is running. Copy this page's address into Paperfeed, under You.", { headers: { "Content-Type": "text/plain" } });
    if (request.headers.get("X-Relay-Key") !== PASSWORD) return say(401, "Wrong password.");
    if (q.has("test")) return say(200, "ok");
    let url = publicUrl(q.get("url")); if (!url) return say(400, "That address is not allowed.");
    try {
      for (let step = 0; step < 2; step++) {
        const { r, url: at } = await get(url); if (!r) return say(502, "The site sent an address that is not allowed.");
        if (!r.ok || !r.body) { await r.body?.cancel(); return say(502, `The site refused (${r.status}).`); }
        const length = +r.headers.get("Content-Length") || 0; if (length > MAX) { await r.body.cancel(); return say(413, "That file is too large."); }
        const html = /html/i.test(r.headers.get("Content-Type") || ""), { head, reader, done } = await peek(r, html ? 300000 : 1024);
        if (latin(head.subarray(0, 1024)).includes("%PDF")) {
          let sent = head.length;
          const body = new ReadableStream({
            start(c) { c.enqueue(head); if (done) c.close(); },
            async pull(c) { const x = await reader.read(); if (x.done) return c.close(); sent += x.value.length; if (sent > MAX) { reader.cancel(); return c.error(new Error("too large")); } c.enqueue(x.value); },
            cancel() { return reader.cancel(); }
          });
          return new Response(body, { headers: { ...cors, "Content-Type": "application/pdf", "Cache-Control": "private, max-age=86400" } });
        }
        await reader.cancel();
        // An article page: publishers name the PDF in a standard tag meant for this.
        const tag = html && (latin(head).match(/<meta\b[^>]*citation_pdf_url[^>]*>/i) || [])[0], link = tag && (tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i) || [])[1];
        url = link && publicUrl(link.replace(/&amp;/g, "&"), at); if (!url || step) return say(415, "No PDF was found at that address.");
      }
    } catch { return say(504, "The site did not answer."); }
    return say(415, "No PDF was found at that address.");
  }
};
