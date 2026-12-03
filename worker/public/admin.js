/* ==========================================================================
   Admin · Website bearbeiten — Dr. Anne Jäger
   Kein Framework, kein Build. Alle Inhalte werden per textContent bzw.
   Text-Knoten eingesetzt – nirgends innerHTML mit fremden Daten.
   Testmodus ohne Backend: /admin/?mock=1 (lädt admin-mock.js).
   ========================================================================== */
(() => {
  'use strict';

  const MOCK = typeof location !== 'undefined' && new URLSearchParams(location.search).get('mock') === '1';
  const PROPOSE_TIMEOUT_MS = 180_000;
  const MAX_EDGE = 2500;
  const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];

  const $ = (id) => document.getElementById(id);

  const state = {
    images: [],          // { id, name, path, alt, used, url }
    proposal: null,      // Antwort von propose/restore + { source }
    proposeCtrl: null,
    busy: false,
    fileLabels: new Map(),
    history: { page: 0, hasMore: false, loading: false, newestSha: null },
    historyDetails: new Map(),
  };

  /* ------------------------------------------------------------------------
     DOM-Helfer
     ---------------------------------------------------------------------- */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, String(v));
      }
    }
    append(el, children);
    return el;
  }
  function append(el, children) {
    for (const c of [children].flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  function clear(el) { el.replaceChildren(); return el; }

  let statusTimer = 0;
  function announce(msg) {
    const el = $('status');
    el.textContent = '';
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { el.textContent = msg; }, 60);
  }

  function safeHttpUrl(url) {
    try {
      const u = new URL(url, location.href);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
    } catch { return null; }
  }

  /* ------------------------------------------------------------------------
     API
     ---------------------------------------------------------------------- */
  class ApiError extends Error {
    constructor(message, { status = 0, kind = 'error' } = {}) {
      super(message);
      this.status = status;
      this.kind = kind; // 'error' | 'auth' | 'network' | 'abort' | 'timeout' | 'conflict'
    }
  }

  const MSG_AUTH = 'Ihre Anmeldung ist abgelaufen. Bitte laden Sie die Seite neu, um sich wieder anzumelden. Ihr Auftragstext bleibt dabei erhalten.';
  const MSG_NETWORK = 'Die Verbindung zum Server ist fehlgeschlagen. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut. Falls das Problem bleibt, laden Sie die Seite neu – möglicherweise ist Ihre Anmeldung abgelaufen.';

  function doFetch(url, opts) {
    if (MOCK) return window.AdminMock.fetch(url, opts);
    return fetch(url, opts);
  }

  async function api(path, { method = 'GET', body, signal } = {}) {
    const opts = {
      method,
      credentials: 'same-origin',
      redirect: 'manual',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal,
    };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await doFetch(path, opts);
    } catch (err) {
      if (err && err.name === 'AbortError') throw new ApiError('Abgebrochen.', { kind: 'abort' });
      throw new ApiError(MSG_NETWORK, { kind: 'network' });
    }
    return parseResponse(res.type === 'opaqueredirect' ? null : res, res.status, res.headers.get('content-type'), () => res.text());
  }

  async function parseResponse(res, status, contentType, readText) {
    // Weiterleitung (Cloudflare Access) oder HTML statt JSON → Sitzung abgelaufen
    if (!res || (status >= 300 && status < 400) || status === 0) {
      throw new ApiError(MSG_AUTH, { status, kind: 'auth' });
    }
    const isJson = /\bjson\b/i.test(contentType || '');
    let text = '';
    try { text = await readText(); } catch { /* leer */ }
    if (!isJson) {
      if (/^\s*</.test(text) || status === 401 || status === 403) {
        throw new ApiError(MSG_AUTH, { status, kind: 'auth' });
      }
      throw new ApiError(`Unerwartete Antwort vom Server (Status ${status}). Bitte versuchen Sie es erneut.`, { status });
    }
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch {
      throw new ApiError(`Die Antwort des Servers war nicht lesbar (Status ${status}).`, { status });
    }
    if (status < 200 || status >= 300) {
      let msg = (data && typeof data.error === 'string' && data.error) || `Es ist ein Fehler aufgetreten (Status ${status}).`;
      // Die Prüfung der Inhalte liefert Einzelheiten mit – die helfen beim Nachfragen.
      if (data && Array.isArray(data.details) && data.details.length) {
        msg += ' ' + data.details.filter((d) => typeof d === 'string').slice(0, 5).join(' · ');
      }
      throw new ApiError(msg, { status, kind: status === 409 ? 'conflict' : (status === 401 ? 'auth' : 'error') });
    }
    return data;
  }

  function uploadFile(blob, filename, onProgress, signal) {
    const form = new FormData();
    form.append('file', blob, filename);
    if (MOCK) {
      return window.AdminMock.upload(form, onProgress, signal)
        .then((r) => parseResponse(r, r.status, r.headers.get('content-type'), () => r.text()))
        .catch((err) => {
          if (err instanceof ApiError) throw err;
          if (err && err.name === 'AbortError') throw new ApiError('Abgebrochen.', { kind: 'abort' });
          throw new ApiError(MSG_NETWORK, { kind: 'network' });
        });
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/admin/upload');
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onerror = () => reject(new ApiError(MSG_NETWORK, { kind: 'network' }));
      xhr.onabort = () => reject(new ApiError('Abgebrochen.', { kind: 'abort' }));
      xhr.onload = () => {
        // Nach einer Weiterleitung auf eine andere Seite (Access-Login) passt die URL nicht mehr.
        const redirected = xhr.responseURL && !xhr.responseURL.includes('/api/admin/upload');
        parseResponse(redirected ? null : xhr, xhr.status, xhr.getResponseHeader('content-type'), () => Promise.resolve(xhr.responseText))
          .then(resolve, reject);
      };
      if (signal) signal.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.send(form);
    });
  }

  /* ------------------------------------------------------------------------
     Meldungen
     ---------------------------------------------------------------------- */
  function errorBox(err, { title, actions } = {}) {
    const kind = err && err.kind;
    const box = h('div', { class: 'alert', role: 'alert' },
      h('p', { class: 'alert__title', text: title || (kind === 'auth' ? 'Bitte neu anmelden' : 'Das hat leider nicht geklappt') }),
      h('p', { text: (err && err.message) || String(err) }),
    );
    const btns = [];
    if (kind === 'auth') btns.push(h('button', { type: 'button', class: 'btn btn--primary', onclick: () => location.reload() }, 'Seite neu laden'));
    if (actions) btns.push(...actions);
    if (btns.length) box.append(h('div', { class: 'actions' }, btns));
    return box;
  }
  function showError(container, err, opts) {
    clear(container).append(errorBox(err, opts));
    if (err && err.kind === 'auth') showSessionExpired();
  }
  function showSessionExpired() {
    const g = $('global-alert');
    if (g.childElementCount) return;
    g.append(errorBox(new ApiError(MSG_AUTH, { kind: 'auth' })));
  }

  /* ------------------------------------------------------------------------
     Diff: Tokenisierung + Myers-Algorithmus
     ---------------------------------------------------------------------- */
  const TOKEN_RE = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;
  function tokenize(text) { return String(text).match(TOKEN_RE) || []; }

  /**
   * Myers O(ND) auf Arrays (Vergleich mit ===). Gibt Läufe zurück:
   * [{ t: 'eq'|'del'|'ins', items: [...] }]. Bei sehr vielen Unterschieden
   * (> maxD) wird auf „alles ersetzt“ zurückgefallen, damit nichts hängt.
   */
  function diffSeq(a, b, maxD = 3000) {
    let pre = 0;
    while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
    let ea = a.length, eb = b.length;
    while (ea > pre && eb > pre && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
    const A = a.slice(pre, ea), B = b.slice(pre, eb);
    const N = A.length, M = B.length;

    const ops = []; // umgekehrte Reihenfolge, Einträge [t, item]
    if (N === 0 || M === 0) {
      for (let i = M - 1; i >= 0; i--) ops.push(['ins', B[i]]);
      for (let i = N - 1; i >= 0; i--) ops.push(['del', A[i]]);
    } else {
      const MAX = N + M;
      const off = MAX + 1;
      const v = new Int32Array(2 * MAX + 3);
      const trace = [];
      let D = -1;
      outer:
      for (let d = 0; d <= MAX; d++) {
        if (d > maxD) break;
        trace.push(v.slice(off - d - 1, off + d + 2)); // Zustand vor Schritt d, Index k → k + d + 1
        for (let k = -d; k <= d; k += 2) {
          let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
          let y = x - k;
          while (x < N && y < M && A[x] === B[y]) { x++; y++; }
          v[off + k] = x;
          if (x >= N && y >= M) { D = d; break outer; }
        }
      }
      if (D < 0) {
        for (let i = M - 1; i >= 0; i--) ops.push(['ins', B[i]]);
        for (let i = N - 1; i >= 0; i--) ops.push(['del', A[i]]);
      } else {
        let x = N, y = M;
        for (let d = D; d > 0; d--) {
          const vv = trace[d];
          const at = (k) => vv[k + d + 1];
          const k = x - y;
          const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
          const pk = down ? k + 1 : k - 1;
          const px = at(pk), py = px - pk;
          while (x > px + (down ? 0 : 1) && y > py + (down ? 1 : 0)) { ops.push(['eq', A[x - 1]]); x--; y--; }
          if (down) { ops.push(['ins', B[y - 1]]); y--; }
          else { ops.push(['del', A[x - 1]]); x--; }
        }
        while (x > 0 && y > 0) { ops.push(['eq', A[x - 1]]); x--; y--; }
      }
    }

    const runs = [];
    const push = (t, item) => {
      const last = runs[runs.length - 1];
      if (last && last.t === t) last.items.push(item); else runs.push({ t, items: [item] });
    };
    for (let i = 0; i < pre; i++) push('eq', a[i]);
    for (let i = ops.length - 1; i >= 0; i--) push(ops[i][0], ops[i][1]);
    for (let i = ea; i < a.length; i++) push('eq', a[i]);
    return runs;
  }

  /**
   * Wort-Diff mit kleiner „semantischer Aufräumung“: Gleichheiten, die nur
   * aus Leerraum/Satzzeichen zwischen zwei Änderungen bestehen, werden der
   * Änderung zugeschlagen – das liest sich ruhiger.
   * Ergebnis: Blöcke { eq: string } | { del: string, ins: string }
   */
  function wordDiff(a, b) {
    const runs = diffSeq(tokenize(a), tokenize(b));
    const blocks = [];
    let cur = null;
    const flush = () => { if (cur) { blocks.push(cur); cur = null; } };
    runs.forEach((r, i) => {
      const text = r.items.join('');
      if (r.t === 'eq') {
        const between = i > 0 && i < runs.length - 1;
        const trivial = /^[\s\p{P}]*$/u.test(text) && text.length <= 3;
        if (between && trivial && cur) { cur.del += text; cur.ins += text; return; }
        flush();
        blocks.push({ eq: text });
      } else {
        if (!cur) cur = { del: '', ins: '' };
        cur[r.t] += text;
      }
    });
    flush();
    // Gemeinsamen Leerraum am Ende einer Änderung in den folgenden gleichen Teil schieben
    for (let i = 0; i < blocks.length - 1; i++) {
      const b = blocks[i], next = blocks[i + 1];
      if (!('del' in b) || !('eq' in next)) continue;
      const ws = /\s+$/.exec(b.del), ws2 = /\s+$/.exec(b.ins);
      if (ws && ws2 && ws[0] === ws2[0] && b.del.length > ws[0].length && b.ins.length > ws[0].length) {
        b.del = b.del.slice(0, -ws[0].length);
        b.ins = b.ins.slice(0, -ws[0].length);
        next.eq = ws[0] + next.eq;
      }
    }
    return blocks;
  }

  function similarity(blocks) {
    let same = 0, total = 0;
    for (const b of blocks) {
      if ('eq' in b) { const n = b.eq.replace(/\s+/g, '').length; same += n * 2; total += n * 2; }
      else total += b.del.replace(/\s+/g, '').length + b.ins.replace(/\s+/g, '').length;
    }
    return total ? same / total : 1;
  }

  /* ------------------------------------------------------------------------
     Darstellung von Werten
     ---------------------------------------------------------------------- */
  const IMG_RE = /^(\/|\.{0,2}\/|[\w-]+\/)[^\s]*\.(jpe?g|png|webp|avif|gif)$/i;

  function displayValue(v) {
    if (v === null || v === undefined) return '';
    if (v === true) return 'ja';
    if (v === false) return 'nein';
    return String(v);
  }

  function valBox(kind, label, content, { whole = false } = {}) {
    return h('div', { class: `val val--${kind}${whole ? ' is-whole' : ''}` },
      h('span', { class: 'val__label', text: label }),
      h('span', { class: 'val__text' }, content),
    );
  }

  function emptyNote() { return h('span', { class: 'val__empty', text: '(leer)' }); }

  function maybeImage(v) {
    if (typeof v === 'string' && IMG_RE.test(v.trim())) {
      const src = safeHttpUrl(v.trim());
      if (src && new URL(src).origin === location.origin) {
        const img = h('img', { class: 'val__img', src, alt: '', loading: 'lazy' });
        img.addEventListener('error', () => img.remove(), { once: true });
        return img;
      }
    }
    return null;
  }

  /** Alt/Neu-Paar; lange Texte mit Hervorhebung einzelner Wörter. */
  function renderPair(oldV, newV) {
    const a = displayValue(oldV), b = displayValue(newV);
    const long = a.length > 50 || b.length > 50 || (/\s/.test(a) && /\s/.test(b) && a.length + b.length > 40);
    const wrap = h('div', { class: 'change__vals' });
    if (long && a && b) {
      const blocks = wordDiff(a, b);
      if (similarity(blocks) >= 0.3) {
        const oldNodes = [], newNodes = [];
        for (const bl of blocks) {
          if ('eq' in bl) { oldNodes.push(bl.eq); newNodes.push(bl.eq); }
          else {
            if (bl.del) oldNodes.push(h('del', { class: 'w', text: bl.del }));
            if (bl.ins) newNodes.push(h('ins', { class: 'w', text: bl.ins }));
          }
        }
        wrap.append(valBox('old', 'Bisher', oldNodes), valBox('new', 'Neu', newNodes));
        return wrap;
      }
    }
    if (!long) wrap.classList.add('change__vals--side');
    wrap.append(
      valBox('old', 'Bisher', a ? [a, maybeImage(oldV)] : emptyNote(), { whole: !!a }),
      valBox('new', 'Neu', b ? [b, maybeImage(newV)] : emptyNote()),
    );
    return wrap;
  }

  function pathNode(parts, badge) {
    const nodes = [];
    parts.forEach((p, i) => {
      if (i) nodes.push(h('span', { class: 'change__path-sep', 'aria-hidden': 'true', text: '›' }));
      nodes.push(h('span', { text: p }));
    });
    const label = parts.join(' › ');
    return h('p', { class: 'change__path', 'aria-label': label || undefined }, nodes, badge || null);
  }

  /* ------------------------------------------------------------------------
     JSON-Diff
     ---------------------------------------------------------------------- */
  const KEY_LABELS = {
    text: 'Text', titel: 'Titel', title: 'Seitentitel', name: 'Name', frage: 'Frage', antwort: 'Antwort',
    absaetze: 'Absätze', punkte: 'Punkte', faq: 'Häufige Fragen', lead: 'Einleitung', teaser: 'Kurztext',
    description: 'Beschreibung (Suchmaschinen)', beschreibung: 'Beschreibung', bild: 'Bild', bildalt: 'Bildbeschreibung',
    alt: 'Bildbeschreibung', url: 'Link', href: 'Link', email: 'E-Mail', telefon: 'Telefon', fax: 'Fax',
    oeffnungszeiten: 'Öffnungszeiten', sprechzeiten: 'Sprechzeiten', hinweis: 'Hinweis', aktiv: 'Aktiv',
    strasse: 'Straße', plz: 'PLZ', ort: 'Ort', land: 'Land', anschrift: 'Anschrift', kontakt: 'Kontakt',
    leistungen: 'Schwerpunkte', schwerpunkt: 'Schwerpunkt', schwerpunkte: 'Schwerpunkte', vertretung: 'Vertretung',
    von: 'Von', bis: 'Bis', datum: 'Datum', tage: 'Tage', zeiten: 'Zeiten', label: 'Bezeichnung', wert: 'Wert',
    h1: 'Hauptüberschrift', navtitel: 'Name im Menü', slug: 'Adresse (URL-Teil)', reihenfolge: 'Reihenfolge',
    seit: 'Seit', praxis: 'Praxis', inhaber: 'Inhaber', ueberschrift: 'Überschrift', untertitel: 'Untertitel',
    aktuellerhinweis: 'Aktueller Hinweis', fakten: 'Eckdaten', erkennen: 'Woran man es erkennt', vorgehen: 'Vorgehen',
    ursachen: 'Ursachen', abklaeren: 'Abklären', taetigkeitsorte: 'Tätigkeitsorte', stand: 'Stand',
  };
  const ITEM_NAME_KEYS = ['titel', 'name', 'frage', 'navTitel', 'praxis', 'label', 'title', 'h1', 'tage', 'tag', 'datum', 'slug', 'id'];

  function prettyKey(key) {
    const k = String(key);
    const known = KEY_LABELS[k.toLowerCase().replace(/[-_\s]/g, '')];
    if (known) return known;
    const words = k.replace(/([a-zäöü])([A-ZÄÖÜ])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  function nameOf(item) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      for (const k of ITEM_NAME_KEYS) {
        const v = item[k];
        if (typeof v === 'string' && v.trim()) return v.trim().length > 60 ? v.trim().slice(0, 57) + '…' : v.trim();
      }
    }
    return null;
  }
  function itemName(item, index) { return nameOf(item) || `Eintrag ${index + 1}`; }
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const stable = (v) => JSON.stringify(v);

  function diffJson(a, b, path = [], out = []) {
    if (stable(a) === stable(b)) return out;
    if (isObj(a) && isObj(b)) {
      const keys = [...Object.keys(b), ...Object.keys(a).filter((k) => !(k in b))];
      for (const k of keys) {
        const p = [...path, prettyKey(k)];
        if (!(k in a)) out.push({ type: 'added', path: p, value: b[k] });
        else if (!(k in b)) out.push({ type: 'removed', path: p, value: a[k] });
        else diffJson(a[k], b[k], p, out);
      }
      return out;
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      diffArray(a, b, path, out);
      return out;
    }
    out.push({ type: 'changed', path, old: a, new: b });
    return out;
  }

  function diffArray(a, b, path, out) {
    const runs = diffSeq(a.map(stable), b.map(stable));
    let ia = 0, ib = 0;
    const regionDel = [], regionIns = [];
    const flushRegion = () => {
      if (!regionDel.length && !regionIns.length) return;
      // Paare bilden: zuerst über gleichen Namen (titel/slug …), dann der Reihe nach
      const dels = regionDel.splice(0), ins = regionIns.splice(0);
      const pairs = [];
      const usedIns = new Set();
      dels.forEach((d) => {
        const name = nameOf(d.v);
        if (!name) return;
        const j = ins.findIndex((x, idx) => !usedIns.has(idx) && nameOf(x.v) === name);
        if (j >= 0) { usedIns.add(j); d.paired = true; pairs.push([d, ins[j]]); }
      });
      const restDel = dels.filter((d) => !d.paired);
      const restIns = ins.filter((_, idx) => !usedIns.has(idx));
      while (restDel.length && restIns.length) pairs.push([restDel.shift(), restIns.shift()]);
      for (const [d, n] of pairs) {
        const label = itemName(n.v, n.i);
        diffJson(d.v, n.v, [...path, label], out);
      }
      const insStables = new Set(restIns.map((x) => stable(x.v)));
      for (const d of restDel) {
        const moved = insStables.has(stable(d.v));
        out.push({ type: moved ? 'moved' : 'removed', path: [...path, itemName(d.v, d.i)], value: d.v });
      }
      const delStables = new Set(restDel.map((x) => stable(x.v)));
      for (const n of restIns) {
        if (delStables.has(stable(n.v))) continue; // schon als „verschoben“ gemeldet
        out.push({ type: 'added', path: [...path, itemName(n.v, n.i)], value: n.v });
      }
    };
    for (const r of runs) {
      if (r.t === 'eq') { flushRegion(); ia += r.items.length; ib += r.items.length; }
      else if (r.t === 'del') for (let k = 0; k < r.items.length; k++) { regionDel.push({ v: a[ia], i: ia }); ia++; }
      else for (let k = 0; k < r.items.length; k++) { regionIns.push({ v: b[ib], i: ib }); ib++; }
    }
    flushRegion();
  }

  function flatten(v, path = [], out = []) {
    if (isObj(v)) { for (const k of Object.keys(v)) flatten(v[k], [...path, prettyKey(k)], out); }
    else if (Array.isArray(v)) {
      if (v.every((x) => !isObj(x) && !Array.isArray(x))) out.push([path, v.map(displayValue).join('\n• ').replace(/^/, v.length ? '• ' : '')]);
      else v.forEach((x, i) => flatten(x, [...path, itemName(x, i)], out));
    } else out.push([path, displayValue(v)]);
    return out;
  }

  function renderStructured(v) {
    if (!isObj(v) && !Array.isArray(v)) {
      const s = displayValue(v);
      return s ? [s, maybeImage(v)] : emptyNote();
    }
    const rows = flatten(v);
    const shown = rows.slice(0, 20);
    const list = h('div', { class: 'fields' }, shown.map(([p, val]) =>
      h('div', { class: 'fields__row' },
        h('span', { class: 'fields__key', text: p.join(' › ') || '–' }),
        h('span', null, val || emptyNote()),
      )));
    if (rows.length > shown.length) list.append(h('p', { class: 'hint', text: `… und ${rows.length - shown.length} weitere Angaben` }));
    return list;
  }

  function renderJsonChange(c) {
    if (c.type === 'changed') {
      return h('div', { class: 'change' }, pathNode(c.path), renderPair(c.old, c.new));
    }
    if (c.type === 'added') {
      return h('div', { class: 'change' }, pathNode(c.path, h('span', { class: 'badge badge--add', text: 'Neu hinzugefügt' })),
        valBox('new', 'Neu', renderStructured(c.value)));
    }
    if (c.type === 'removed') {
      return h('div', { class: 'change' }, pathNode(c.path, h('span', { class: 'badge badge--del', text: 'Wird entfernt' })),
        valBox('old', 'Bisher', renderStructured(c.value)));
    }
    return h('div', { class: 'change' }, pathNode(c.path, h('span', { class: 'badge', text: 'Reihenfolge geändert' })));
  }

  /* ------------------------------------------------------------------------
     Markdown-Diff
     ---------------------------------------------------------------------- */
  function splitFrontmatter(src) {
    const s = String(src ?? '').replace(/\r\n?/g, '\n');
    const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(s);
    if (!m) return { fm: null, body: s };
    const fm = {};
    let key = null;
    for (const line of m[1].split('\n')) {
      const km = /^([^\s:#][^:]*):[ \t]?(.*)$/.exec(line);
      if (km) { key = km[1].trim(); fm[key] = unquote(km[2].trim()); }
      else if (key && line.trim()) fm[key] = (fm[key] ? fm[key] + '\n' : '') + line.trim();
    }
    return { fm, body: s.slice(m[0].length) };
  }
  function unquote(v) {
    const m = /^(["'])([\s\S]*)\1$/.exec(v);
    return m ? m[2] : v;
  }
  const splitBlocks = (body) => body.split(/\n[ \t]*\n+/).map((b) => b.replace(/^\n+|\s+$/g, '')).filter((b) => b.length);

  function truncate(text, n, fromEnd) {
    if (text.length <= n) return text;
    return fromEnd ? '… ' + text.slice(-n).replace(/^\S*\s/, '') : text.slice(0, n).replace(/\s\S*$/, '') + ' …';
  }

  function renderMarkdownDiff(before, after) {
    const A = splitFrontmatter(before), B = splitFrontmatter(after);
    const items = [];

    // Kopfdaten (Frontmatter) als Felder
    const fa = A.fm || {}, fb = B.fm || {};
    const keys = [...Object.keys(fb), ...Object.keys(fa).filter((k) => !(k in fb))];
    for (const k of keys) {
      if (fa[k] === fb[k]) continue;
      const p = ['Seitenangaben', prettyKey(k)];
      if (!(k in fa)) items.push(h('div', { class: 'change' }, pathNode(p, h('span', { class: 'badge badge--add', text: 'Neu hinzugefügt' })), valBox('new', 'Neu', fb[k] || emptyNote())));
      else if (!(k in fb)) items.push(h('div', { class: 'change' }, pathNode(p, h('span', { class: 'badge badge--del', text: 'Wird entfernt' })), valBox('old', 'Bisher', fa[k] || emptyNote(), { whole: true })));
      else items.push(h('div', { class: 'change' }, pathNode(p), renderPair(fa[k], fb[k])));
    }

    // Text: erst absatzweise, dann innerhalb geänderter Absätze wortweise
    const ba = splitBlocks(A.body), bb = splitBlocks(B.body);
    const runs = diffSeq(ba, bb);
    const seq = []; // { t: 'eq', text } | { t: 'chg', dels: [], inss: [] }
    for (const r of runs) {
      if (r.t === 'eq') r.items.forEach((text) => seq.push({ t: 'eq', text }));
      else {
        let last = seq[seq.length - 1];
        if (!last || last.t !== 'chg') { last = { t: 'chg', dels: [], inss: [] }; seq.push(last); }
        (r.t === 'del' ? last.dels : last.inss).push(...r.items);
      }
    }
    const changedIdx = seq.map((s, i) => (s.t === 'chg' ? i : -1)).filter((i) => i >= 0);
    if (changedIdx.length) {
      const textBox = h('div', { class: 'change' }, pathNode(['Seitentext']));
      const vals = h('div', { class: 'change__vals' });
      textBox.append(vals);
      const visible = new Set();
      for (const i of changedIdx) { visible.add(i - 1); visible.add(i); visible.add(i + 1); }
      let hidden = 0;
      const flushHidden = () => {
        if (hidden) vals.append(h('p', { class: 'skip', text: hidden === 1 ? '… 1 unveränderter Absatz …' : `… ${hidden} unveränderte Absätze …` }));
        hidden = 0;
      };
      seq.forEach((s, i) => {
        if (!visible.has(i)) { hidden++; return; }
        flushHidden();
        if (s.t === 'eq') {
          const before = seq[i + 1] && seq[i + 1].t === 'chg';
          vals.append(valBox('ctx', 'Unverändert', truncate(s.text, 240, before)));
          return;
        }
        const n = Math.min(s.dels.length, s.inss.length);
        for (let j = 0; j < n; j++) vals.append(...renderPair(s.dels[j], s.inss[j]).childNodes);
        for (let j = n; j < s.dels.length; j++) vals.append(valBox('old', 'Absatz wird entfernt', s.dels[j], { whole: true }));
        for (let j = n; j < s.inss.length; j++) vals.append(valBox('new', 'Neuer Absatz', s.inss[j]));
      });
      flushHidden();
      items.push(textBox);
    }
    return items;
  }

  /* ------------------------------------------------------------------------
     Änderungsliste (Vorschau und Verlauf)
     ---------------------------------------------------------------------- */
  function renderFileCard(ch) {
    const isNew = ch.before == null && ch.after != null;
    const isDel = ch.after == null && ch.before != null;
    const label = ch.label || state.fileLabels.get(ch.path) || ch.path;
    const card = h('article', { class: 'file-card' },
      h('header', { class: 'file-card__head' },
        h('h3', { class: 'file-card__title' }, label, ' ',
          isNew ? h('span', { class: 'badge badge--add', text: 'Neue Datei' }) : null,
          isDel ? h('span', { class: 'badge badge--del', text: 'Wird gelöscht' }) : null),
        h('span', { class: 'file-card__path', text: ch.path }),
      ),
    );
    const body = h('div', { class: 'file-card__body' });
    card.append(body);

    if (isDel) {
      body.append(h('p', { text: 'Diese Datei wird vollständig von der Website entfernt.' }));
      return card;
    }

    let items = [];
    if (ch.kind === 'json') {
      let a, b, ok = true;
      try { a = ch.before == null ? undefined : JSON.parse(ch.before); b = JSON.parse(ch.after); } catch { ok = false; }
      if (ok) {
        if (isNew) items = [h('div', { class: 'change' }, valBox('new', 'Inhalt', renderStructured(b)))];
        else items = diffJson(a, b).map(renderJsonChange);
      } else {
        items = renderMarkdownDiff(ch.before || '', ch.after || '');
      }
    } else if (isNew) {
      items = [h('div', { class: 'change' }, valBox('new', 'Inhalt', String(ch.after)))];
    } else {
      items = renderMarkdownDiff(ch.before || '', ch.after || '');
    }
    if (!items.length) items = [h('p', { class: 'hint', text: 'Nur die Formatierung der Datei ändert sich, nicht der Inhalt.' })];
    body.append(...items);
    return card;
  }

  function renderChanges(changes) {
    return h('div', { class: 'stack' }, changes.map(renderFileCard));
  }

  /* ------------------------------------------------------------------------
     Bilder
     ---------------------------------------------------------------------- */
  let imgSeq = 0;

  function loadImage(file) {
    if ('createImageBitmap' in window) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  function hasTransparency(src, w, h_) {
    const scale = Math.min(1, 512 / Math.max(w, h_));
    const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h_ * scale));
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, cw, ch);
    const data = ctx.getImageData(0, 0, cw, ch).data;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    return false;
  }

  async function prepareImage(file) {
    const src = await loadImage(file);
    const w = src.width, hgt = src.height;
    const scale = Math.min(1, MAX_EDGE / Math.max(w, hgt));
    const tw = Math.round(w * scale), th = Math.round(hgt * scale);
    const transparent = file.type !== 'image/jpeg' && hasTransparency(src, w, hgt);
    const canvas = document.createElement('canvas');
    canvas.width = tw; canvas.height = th;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (!transparent) { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, tw, th); }
    ctx.drawImage(src, 0, 0, tw, th);
    if (src.close) src.close();
    const type = transparent ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), type, transparent ? undefined : 0.85));
    const base = file.name.replace(/\.[^.]+$/, '') || 'bild';
    return { blob, name: `${base}.${transparent ? 'png' : 'jpg'}`, width: tw, height: th, resized: scale < 1 };
  }

  function handleFiles(fileList) {
    for (const file of Array.from(fileList || [])) addImage(file);
  }

  async function addImage(file) {
    const id = `img-${++imgSeq}`;
    const item = { id, name: file.name, path: null, alt: '', used: false, url: null };
    const status = h('p', { class: 'image-card__status', text: 'Wird vorbereitet …' });
    const progress = h('progress', { max: '100', 'aria-label': `Fortschritt für ${file.name}` });
    const thumb = h('img', { class: 'image-card__thumb', alt: '' });
    const body = h('div', { class: 'image-card__body' }, h('p', { class: 'image-card__name', text: file.name }), status, progress);
    const card = h('li', { class: 'image-card', id }, thumb, body);
    $('image-list').append(card);

    const fail = (msg) => {
      progress.remove();
      status.textContent = '';
      body.append(errorBox(new ApiError(msg.message || msg, { kind: msg.kind })),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn--link', onclick: () => card.remove() }, 'Hinweis entfernen')));
      if (msg.kind === 'auth') showSessionExpired();
      announce(`Bild ${file.name} konnte nicht hochgeladen werden.`);
    };

    if (!ACCEPTED.includes(file.type)) {
      fail(`„${file.name}“ ist kein unterstütztes Bildformat. Bitte verwenden Sie JPEG, PNG oder WebP.`);
      return;
    }

    let prepared;
    try {
      prepared = await prepareImage(file);
    } catch {
      fail(`„${file.name}“ konnte nicht gelesen werden. Ist die Datei vielleicht beschädigt?`);
      return;
    }
    item.url = URL.createObjectURL(prepared.blob);
    thumb.src = item.url;
    status.textContent = 'Wird hochgeladen … 0 %';
    progress.value = 0;

    let result;
    try {
      result = await uploadFile(prepared.blob, prepared.name, (p) => {
        const pct = Math.round(p * 100);
        progress.value = pct;
        status.textContent = `Wird hochgeladen … ${pct} %`;
      });
    } catch (err) {
      fail(err);
      return;
    }

    item.path = String(result.path || '');
    item.alt = String(result.altText || '');
    state.images.push(item);
    progress.remove();

    const altId = `${id}-alt`;
    const altInput = h('input', { type: 'text', id: altId, value: item.alt, 'aria-describedby': `${altId}-hint` });
    altInput.addEventListener('input', () => { item.alt = altInput.value; });
    const useBtn = h('button', { type: 'button', class: 'btn btn--secondary btn--small' }, 'Im Auftrag verwenden');
    const removeBtn = h('button', { type: 'button', class: 'btn btn--link' }, 'Aus der Liste entfernen');

    const refresh = () => {
      card.classList.toggle('is-used', item.used);
      useBtn.textContent = item.used ? 'Nicht mehr verwenden' : 'Im Auftrag verwenden';
      useBtn.setAttribute('aria-pressed', String(item.used));
      status.textContent = item.used
        ? 'Wird beim nächsten Vorschlag mitgeschickt.'
        : `Hochgeladen${prepared.resized ? ` und auf ${prepared.width} × ${prepared.height} Pixel verkleinert` : ''}.`;
    };
    useBtn.addEventListener('click', () => {
      item.used = !item.used;
      const ta = $('auftrag');
      const ref = `[Bild: ${item.path}]`;
      if (item.used) {
        if (!ta.value.includes(ref)) ta.value = (ta.value.replace(/\s+$/, '') + (ta.value.trim() ? '\n' : '') + ref + ' ');
      } else {
        ta.value = ta.value.replace(ref, '').replace(/\n{3,}/g, '\n\n');
      }
      refresh();
      announce(item.used ? 'Bild wird im Auftrag verwendet.' : 'Bild wird nicht mehr verwendet.');
    });
    removeBtn.addEventListener('click', () => {
      if (item.used) useBtn.click();
      state.images = state.images.filter((x) => x !== item);
      URL.revokeObjectURL(item.url);
      card.remove();
      $('auftrag').focus();
    });

    thumb.alt = item.alt;
    body.replaceChildren(
      h('p', { class: 'image-card__name', text: prepared.name }),
      h('p', { class: 'image-card__path' }, 'Gespeichert als ', h('code', { text: item.path })),
      h('div', { class: 'field' },
        h('label', { class: 'label', for: altId, text: 'Bildbeschreibung (für blinde Menschen und Suchmaschinen)' }),
        altInput,
        h('p', { class: 'hint', id: `${altId}-hint`, text: 'Bitte prüfen und bei Bedarf anpassen.' })),
      status,
      h('div', { class: 'actions' }, useBtn, removeBtn),
    );
    refresh();
    announce(`Bild ${prepared.name} wurde hochgeladen.`);
  }

  function setupImages() {
    const input = $('file-input');
    const zone = $('dropzone');
    input.addEventListener('change', () => { handleFiles(input.files); input.value = ''; });
    let depth = 0;
    zone.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; zone.classList.add('is-over'); });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    zone.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; zone.classList.remove('is-over'); } });
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      zone.classList.remove('is-over');
      handleFiles(e.dataTransfer.files);
    });
    // Daneben fallen gelassene Dateien sollen die Seite nicht verlassen
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());
    // Bilder aus der Zwischenablage ins Textfeld einfügen
    $('auftrag').addEventListener('paste', (e) => {
      const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
      if (files.length) { e.preventDefault(); handleFiles(files); }
    });
  }

  /* ------------------------------------------------------------------------
     Vorschlag erstellen
     ---------------------------------------------------------------------- */
  const LOADING_MSGS = [
    'Claude liest die Inhalte der Website …',
    'Der Vorschlag wird vorbereitet …',
    'Das dauert meist zwischen 10 und 60 Sekunden. Sie können in Ruhe warten.',
    'Gleich fertig – sorgfältige Arbeit braucht einen Moment.',
  ];
  let loadingTimer = 0;

  function setBusy(on, msgs = LOADING_MSGS) {
    state.busy = on;
    const form = $('propose-form');
    $('propose-btn').disabled = on;
    $('auftrag').readOnly = on;
    form.setAttribute('aria-busy', String(on));
    $('loading').hidden = !on;
    clearInterval(loadingTimer);
    document.querySelectorAll('[data-needs-idle]').forEach((b) => { b.disabled = on; });
    if (on) {
      const started = Date.now();
      $('loading-text').textContent = msgs[0];
      $('loading-elapsed').textContent = '';
      announce(msgs[0]);
      loadingTimer = setInterval(() => {
        const s = Math.round((Date.now() - started) / 1000);
        $('loading-elapsed').textContent = s < 5 ? '' : `Seit ${s} Sekunden`;
        const idx = Math.min(msgs.length - 1, Math.floor(s / 9));
        $('loading-text').textContent = msgs[idx];
      }, 1000);
    }
  }

  async function runProposal(request, source) {
    if (state.busy) return;
    clear($('propose-error'));
    hidePreview();
    const ctrl = new AbortController();
    state.proposeCtrl = ctrl;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, PROPOSE_TIMEOUT_MS);
    setBusy(true, source.type === 'restore'
      ? ['Der frühere Stand wird zusammengestellt …', 'Einen Moment bitte …']
      : LOADING_MSGS);
    try {
      const data = await request(ctrl.signal);
      state.proposal = { ...data, changes: Array.isArray(data.changes) ? data.changes : [], source };
      renderProposal();
    } catch (err) {
      if (err.kind === 'abort') {
        if (timedOut) showError($('propose-error'), new ApiError('Das hat ungewöhnlich lange gedauert, deshalb wurde die Anfrage abgebrochen. Bitte versuchen Sie es erneut – gern auch mit einem kürzeren Auftrag.'));
        else announce('Abgebrochen.');
      } else {
        showError($('propose-error'), err);
        announce('Fehler: ' + err.message);
        if (source.type === 'restore') $('propose-error').scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    } finally {
      clearTimeout(timer);
      state.proposeCtrl = null;
      setBusy(false);
    }
  }

  function proposeFromForm() {
    const prompt = $('auftrag').value.trim();
    if (!prompt) {
      showError($('propose-error'), new ApiError('Bitte beschreiben Sie zuerst, was geändert werden soll.'), { title: 'Noch kein Auftrag' });
      $('auftrag').focus();
      return;
    }
    const images = state.images.filter((i) => i.used).map((i) => ({ path: i.path, alt: i.alt.trim() || undefined }));
    const body = { prompt };
    if (images.length) body.images = images;
    runProposal((signal) => api('/api/admin/propose', { method: 'POST', body, signal }), { type: 'prompt', prompt, images });
  }

  function restoreSha(sha, label) {
    runProposal((signal) => api('/api/admin/restore', { method: 'POST', body: { sha }, signal }), { type: 'restore', sha, label });
  }

  function redoProposal() {
    const src = state.proposal && state.proposal.source;
    if (!src) return;
    if (src.type === 'restore') { restoreSha(src.sha, src.label); return; }
    const body = { prompt: src.prompt };
    if (src.images && src.images.length) body.images = src.images;
    runProposal((signal) => api('/api/admin/propose', { method: 'POST', body, signal }), src);
  }

  /* ------------------------------------------------------------------------
     Vorschau
     ---------------------------------------------------------------------- */
  function hidePreview() {
    state.proposal = null;
    $('preview').hidden = true;
    clear($('preview-body'));
  }

  function showPreviewSection(focusEl) {
    const sec = $('preview');
    sec.hidden = false;
    (focusEl || $('h-preview')).focus({ preventScroll: true });
    sec.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }

  function renderProposal() {
    const p = state.proposal;
    const body = clear($('preview-body'));
    const isRestore = p.source.type === 'restore';
    $('h-preview').textContent = isRestore ? 'Vorschau: Wiederherstellung' : 'Vorschau';

    if (p.summary) {
      body.append(h('div', { class: 'summary' },
        h('span', { class: 'eyebrow summary__label', text: isRestore ? 'Was sich ändert' : 'Das schlägt Claude vor' }),
        String(p.summary)));
    }

    const hasChanges = p.changes.length > 0;

    if (p.rueckfrage) {
      const answerId = 'rueckfrage-antwort';
      const answer = h('textarea', { id: answerId, rows: '3' });
      const send = () => {
        const a = answer.value.trim();
        if (!a) { answer.focus(); return; }
        const prev = p.source.prompt || $('auftrag').value.trim();
        const combined = `${prev}\n\nRückfrage: ${p.rueckfrage}\nAntwort: ${a}`;
        $('auftrag').value = combined;
        hidePreview();
        proposeFromForm();
      };
      answer.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); });
      const q = h('div', { class: 'question', role: hasChanges ? null : 'alert' },
        h('p', { class: 'question__label', text: 'Rückfrage' }),
        h('p', { class: 'question__text', text: String(p.rueckfrage) }));
      if (!hasChanges && p.source.type === 'prompt') {
        q.append(
          h('div', { class: 'field' },
            h('label', { class: 'label', for: answerId, text: 'Ihre Antwort' }), answer,
            h('p', { class: 'hint', text: 'Ihre Antwort wird zusammen mit dem ursprünglichen Auftrag erneut geschickt.' })),
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn btn--primary', 'data-needs-idle': true, onclick: send }, 'Antwort senden'),
            h('button', { type: 'button', class: 'btn btn--secondary', onclick: () => { hidePreview(); $('auftrag').focus(); } }, 'Auftrag selbst überarbeiten')));
      }
      body.append(q);
      if (!hasChanges) {
        showPreviewSection(p.source.type === 'prompt' ? answer : null);
        announce('Claude hat eine Rückfrage.');
        return;
      }
    }

    if (!hasChanges) {
      body.append(h('div', { class: 'alert alert--info', role: 'status' },
        h('p', { class: 'alert__title', text: 'Keine Änderungen nötig' }),
        h('p', { text: isRestore ? 'Die Website entspricht bereits diesem Stand.' : 'Nach dem Vorschlag muss an der Website nichts geändert werden. Formulieren Sie den Auftrag bei Bedarf genauer.' })),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn--secondary', onclick: () => { hidePreview(); $('auftrag').focus(); } }, 'Schließen')));
      showPreviewSection();
      announce('Keine Änderungen nötig.');
      return;
    }

    const n = p.changes.length;
    body.append(h('p', { class: 'hint', text: n === 1 ? 'Diese Seite der Website ändert sich:' : `Diese ${n} Bereiche der Website ändern sich:` }));
    body.append(renderChanges(p.changes));

    const result = h('div', { id: 'publish-result' });
    const publishBtn = h('button', { type: 'button', class: 'btn btn--primary', 'data-needs-idle': true }, 'Veröffentlichen');
    const discardBtn = h('button', { type: 'button', class: 'btn btn--secondary', 'data-needs-idle': true }, 'Verwerfen');
    publishBtn.addEventListener('click', () => publish(publishBtn, discardBtn, result));
    discardBtn.addEventListener('click', () => {
      hidePreview();
      announce('Vorschlag verworfen. Es wurde nichts geändert.');
      $('auftrag').focus();
    });
    body.append(result, h('div', { class: 'actions preview-actions' }, publishBtn, discardBtn));
    showPreviewSection();
    announce(`Vorschlag ist fertig: ${n} ${n === 1 ? 'Änderung' : 'Änderungen'}. Bitte prüfen.`);
  }

  async function publish(publishBtn, discardBtn, result) {
    const p = state.proposal;
    if (!p || state.busy) return;
    state.busy = true;
    publishBtn.disabled = true;
    discardBtn.disabled = true;
    $('propose-btn').disabled = true;
    publishBtn.replaceChildren(h('span', { class: 'spinner spinner--small', 'aria-hidden': 'true' }), ' Wird veröffentlicht …');
    clear(result);
    announce('Wird veröffentlicht …');
    try {
      const data = await api('/api/admin/publish', {
        method: 'POST',
        body: { baseSha: p.baseSha, summary: p.summary, changes: p.changes.map((c) => ({ path: c.path, after: c.after })) },
      });
      onPublished(data);
    } catch (err) {
      publishBtn.textContent = 'Veröffentlichen';
      publishBtn.disabled = false;
      discardBtn.disabled = false;
      if (err.kind === 'conflict') {
        publishBtn.disabled = true;
        result.append(h('div', { class: 'alert alert--warn', role: 'alert' },
          h('p', { class: 'alert__title', text: 'Die Website wurde in der Zwischenzeit geändert' }),
          h('p', { text: 'Seit dieser Vorschlag erstellt wurde, hat sich am Inhalt etwas geändert – zum Beispiel durch eine andere Person. Damit nichts überschrieben wird, wurde nichts veröffentlicht.' }),
          err.message ? h('p', { class: 'hint', text: `Meldung des Servers: ${err.message}` }) : null,
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn btn--primary', 'data-needs-idle': true, onclick: redoProposal }, 'Vorschlag neu erstellen'))));
        announce('Konflikt: Die Website wurde zwischenzeitlich geändert.');
      } else {
        result.append(errorBox(err));
        if (err.kind === 'auth') showSessionExpired();
        announce('Fehler: ' + err.message);
      }
    } finally {
      state.busy = false;
      $('propose-btn').disabled = false;
    }
  }

  function onPublished(data) {
    const commitUrl = safeHttpUrl(data.commitUrl);
    const body = clear($('preview-body'));
    $('h-preview').textContent = 'Veröffentlicht';
    body.append(h('div', { class: 'alert alert--ok', role: 'status' },
      h('p', { class: 'alert__title', text: 'Veröffentlicht – die Änderung ist in etwa 1–2 Minuten online.' }),
      state.proposal && state.proposal.summary ? h('p', { text: state.proposal.summary }) : null,
      h('div', { class: 'actions' },
        h('a', { class: 'btn btn--secondary', href: 'https://hnojaeger.de/', target: '_blank', rel: 'noopener' }, 'Website ansehen'),
        commitUrl ? h('a', { class: 'btn btn--link', href: commitUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Technische Details auf GitHub') : null,
        h('button', { type: 'button', class: 'btn btn--link', onclick: () => { hidePreview(); $('auftrag').focus(); } }, 'Hinweis schließen'))));
    // Formular zurücksetzen
    if (state.proposal && state.proposal.source.type === 'prompt') { $('auftrag').value = ''; saveDraft(); }
    for (const img of state.images.filter((i) => i.used)) {
      URL.revokeObjectURL(img.url);
      document.getElementById(img.id)?.remove();
    }
    state.images = state.images.filter((i) => !i.used);
    state.proposal = null;
    announce('Veröffentlicht. Die Änderung ist in etwa ein bis zwei Minuten online.');
    $('h-preview').focus({ preventScroll: true });
    loadHistory(true);
  }

  /* ------------------------------------------------------------------------
     Verlauf
     ---------------------------------------------------------------------- */
  const dateFmt = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin', weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  function fmtDate(iso) {
    const d = new Date(iso);
    return isNaN(d) ? String(iso || '') : `${dateFmt.format(d)} Uhr`;
  }

  async function loadHistory(reset = false) {
    const hs = state.history;
    if (hs.loading) return;
    hs.loading = true;
    const list = $('history-list');
    const more = $('history-more');
    const page = reset ? 1 : hs.page + 1;
    list.setAttribute('aria-busy', 'true');
    more.disabled = true;
    more.textContent = 'Wird geladen …';
    clear($('history-error'));
    try {
      const data = await api(`/api/admin/history?page=${page}`);
      const entries = Array.isArray(data.entries) ? data.entries : [];
      if (reset) { clear(list); state.historyDetails.clear(); hs.newestSha = entries[0] ? entries[0].sha : null; }
      entries.forEach((e) => list.append(renderEntry(e)));
      hs.page = page;
      hs.hasMore = !!data.hasMore;
      $('history-empty').hidden = list.childElementCount > 0;
      if (!reset && entries.length) announce(`${entries.length} weitere Einträge geladen.`);
    } catch (err) {
      showError($('history-error'), err, {
        title: 'Der Verlauf konnte nicht geladen werden',
        actions: [h('button', { type: 'button', class: 'btn btn--secondary', onclick: () => loadHistory(reset || hs.page === 0) }, 'Erneut versuchen')],
      });
    } finally {
      hs.loading = false;
      list.setAttribute('aria-busy', 'false');
      more.disabled = false;
      more.textContent = 'Mehr laden';
      more.hidden = !hs.hasMore;
    }
  }

  function renderEntry(e) {
    const panelId = `entry-${e.sha}`;
    const files = Array.isArray(e.files) ? e.files : [];
    const fileText = files.length
      ? files.map((f) => state.fileLabels.get(f) || f).join(', ')
      : '';
    const toggle = h('button', { type: 'button', class: 'entry__toggle', 'aria-expanded': 'false', 'aria-controls': panelId },
      h('svg', { class: 'entry__chev', viewBox: '0 0 24 24', 'aria-hidden': 'true' }),
      h('span', { class: 'entry__summary', text: e.summary || '(ohne Beschreibung)' }),
      h('span', { class: 'entry__meta', text: [fmtDate(e.date), e.author, fileText].filter(Boolean).join(' · ') }),
    );
    // Chevron als SVG-Pfad (mit Namespace)
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'entry__chev');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.75');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'm9 6 6 6-6 6');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    toggle.firstChild.replaceWith(svg);

    const panel = h('div', { class: 'entry__panel', id: panelId, hidden: true });
    const isNewest = e.sha === state.history.newestSha;
    const restoreBtn = isNewest
      ? h('span', { class: 'entry__current', text: 'Aktueller Stand' })
      : h('button', { type: 'button', class: 'btn btn--secondary btn--small', 'data-needs-idle': true }, 'Diesen Stand wiederherstellen');
    if (!isNewest) restoreBtn.addEventListener('click', () => confirmRestore(e, restoreBtn));

    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') !== 'true';
      toggle.setAttribute('aria-expanded', String(open));
      panel.hidden = !open;
      if (open && !panel.dataset.loaded) loadEntryDetail(e.sha, panel);
    });

    return h('li', { class: 'entry' }, h('div', { class: 'entry__row' }, toggle, restoreBtn), panel);
  }

  async function loadEntryDetail(sha, panel) {
    panel.replaceChildren(h('p', { class: 'hint' }, h('span', { class: 'spinner spinner--small', 'aria-hidden': 'true' }), ' Änderungen werden geladen …'));
    try {
      let d = state.historyDetails.get(sha);
      if (!d) { d = await api(`/api/admin/history/${encodeURIComponent(sha)}`); state.historyDetails.set(sha, d); }
      panel.dataset.loaded = '1';
      const changes = Array.isArray(d.changes) ? d.changes : [];
      const body = typeof d.body === 'string' ? d.body.trim() : '';
      panel.replaceChildren(
        body && body !== (d.summary || '').trim() ? h('p', { class: 'entry__body', text: body }) : '',
        changes.length ? renderChanges(changes) : h('p', { class: 'hint', text: 'Zu diesem Eintrag sind keine Inhaltsänderungen gespeichert.' }),
      );
    } catch (err) {
      panel.replaceChildren(errorBox(err, {
        title: 'Die Details konnten nicht geladen werden',
        actions: [h('button', { type: 'button', class: 'btn btn--secondary', onclick: () => loadEntryDetail(sha, panel) }, 'Erneut versuchen')],
      }));
      if (err.kind === 'auth') showSessionExpired();
    }
  }

  function confirmRestore(entry, opener) {
    if (state.busy) return;
    const dlg = $('restore-dialog');
    const label = `„${entry.summary || 'ohne Beschreibung'}“ vom ${fmtDate(entry.date)}`;
    $('restore-what').textContent = label;
    const onClose = () => {
      dlg.removeEventListener('close', onClose);
      if (dlg.returnValue === 'confirm') {
        if (state.proposal && !confirm('Der aktuelle, noch nicht veröffentlichte Vorschlag wird dabei verworfen. Fortfahren?')) { opener.focus(); return; }
        hidePreview();
        restoreSha(entry.sha, label);
      } else {
        opener.focus();
      }
    };
    dlg.returnValue = '';
    dlg.addEventListener('close', onClose);
    if (typeof dlg.showModal === 'function') {
      dlg.showModal();
      dlg.querySelector('button[value="cancel"]').focus();
    } else if (confirm('Diesen Stand wiederherstellen? Spätere Änderungen werden rückgängig gemacht, bleiben aber im Verlauf erhalten.')) {
      dlg.returnValue = 'confirm';
      onClose();
    }
  }

  /* ------------------------------------------------------------------------
     Entwurf des Auftrags (übersteht ein Neuladen, z. B. nach Neuanmeldung)
     ---------------------------------------------------------------------- */
  const DRAFT_KEY = 'hnojaeger-admin-entwurf';
  function saveDraft() {
    try {
      const v = $('auftrag').value;
      if (v.trim()) sessionStorage.setItem(DRAFT_KEY, v); else sessionStorage.removeItem(DRAFT_KEY);
    } catch { /* Speicher nicht verfügbar */ }
  }
  function restoreDraft() {
    try {
      const v = sessionStorage.getItem(DRAFT_KEY);
      if (v && !$('auftrag').value) $('auftrag').value = v;
    } catch { /* Speicher nicht verfügbar */ }
  }

  /* ------------------------------------------------------------------------
     Start
     ---------------------------------------------------------------------- */
  async function loadMe() {
    try {
      const me = await api('/api/admin/me');
      $('me-email').textContent = me.email || 'unbekannt';
    } catch (err) {
      $('me-email').textContent = 'unbekannt';
      if (err.kind === 'auth') showSessionExpired();
    }
  }

  async function loadFiles() {
    try {
      const data = await api('/api/admin/files');
      const files = Array.isArray(data.files) ? data.files : [];
      files.forEach((f) => state.fileLabels.set(f.path, f.label || f.path));
      if (files.length) {
        const labels = [...new Set(files.map((f) => f.label || f.path))];
        $('files-list').replaceChildren(...labels.map((l) => h('li', { text: l })));
        $('files-hint').hidden = false;
      }
    } catch { /* optional – Hinweisliste bleibt verborgen */ }
  }

  function setupMockBanner() {
    const b = $('mock-banner');
    b.hidden = false;
    b.append(h('strong', { text: 'Testmodus' }),
      ' – es werden keine echten Änderungen gespeichert. Stichworte im Auftrag zum Ausprobieren: ',
      '„Urlaub“ (Rückfrage), „Impressum“, „Foto“ (oder ein Bild verwenden), „Konflikt“ (409 beim Veröffentlichen), ',
      '„Fehler“ (Serverfehler), „abgelaufen“ (Anmeldung abgelaufen). Alles andere ändert Sprechzeiten und Häufige Fragen.');
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`${src} konnte nicht geladen werden`));
      document.head.append(s);
    });
  }

  async function init() {
    if (MOCK) {
      await loadScript('/admin-mock.js');
      setupMockBanner();
    }
    $('propose-form').addEventListener('submit', (e) => { e.preventDefault(); proposeFromForm(); });
    $('auftrag').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); proposeFromForm(); }
    });
    $('cancel-btn').addEventListener('click', () => { if (state.proposeCtrl) state.proposeCtrl.abort(); $('auftrag').focus(); });
    $('history-more').addEventListener('click', () => loadHistory(false));
    window.addEventListener('beforeunload', (e) => {
      if (state.proposal && state.proposal.changes.length) { e.preventDefault(); e.returnValue = ''; }
    });
    restoreDraft();
    $('auftrag').addEventListener('input', saveDraft);
    $('propose-form').addEventListener('submit', saveDraft);
    window.addEventListener('pagehide', saveDraft);
    setupImages();
    loadMe();
    await loadFiles(); // Bezeichnungen für den Verlauf
    loadHistory(true);
  }

  // Für Tests in Node exportierbar, im Browser ohne Wirkung
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { diffSeq, wordDiff, diffJson, splitFrontmatter };
    return;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
