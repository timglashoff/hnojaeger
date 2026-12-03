/* ==========================================================================
   Admin · Test-API (nur mit /admin/?mock=1 geladen)
   Bildet den API-Vertrag im Speicher nach: Dateien, Verlauf mit Ständen,
   Vorschläge, Veröffentlichen (inkl. 409), Wiederherstellen, Upload.
   Beim Neuladen der Seite ist alles wieder im Ausgangszustand.
   ========================================================================== */
(() => {
  'use strict';

  const FILES = [
    { path: 'src/content/site.json', label: 'Praxisdaten & Sprechzeiten', kind: 'json' },
    { path: 'src/content/leistungen.json', label: 'Schwerpunkte (Fachseiten)', kind: 'json' },
    { path: 'src/content/seiten/impressum.md', label: 'Impressum', kind: 'markdown' },
    { path: 'src/content/seiten/datenschutz.md', label: 'Datenschutzerklärung', kind: 'markdown' },
  ];
  const fileMeta = (p) => FILES.find((f) => f.path === p);

  /* --- Ausgangsinhalte ---------------------------------------------------- */
  const site0 = {
    praxis: {
      name: 'Dr. med. Anne Jäger',
      rolle: 'Fachärztin für Hals-Nasen-Ohrenheilkunde',
      email: 'kontakt@hnojaeger.de',
    },
    aktuellerHinweis: { aktiv: false, titel: '', text: '' },
    taetigkeitsorte: [
      {
        praxis: 'HNO Rodenkirchen',
        ort: 'Köln-Rodenkirchen',
        seit: 'seit Januar 2026',
        url: 'https://hno-rodenkirchen.de/',
        sprechzeiten: [
          { tage: 'Montag und Dienstag', zeiten: '8:00–13:00 Uhr' },
          { tage: 'Donnerstag', zeiten: '14:00–18:00 Uhr' },
        ],
      },
      {
        praxis: 'HNO Zentrum Hennef',
        ort: 'Hennef',
        seit: 'seit März 2026',
        url: 'https://hno-zentrum-hennef.de/',
        sprechzeiten: [{ tage: 'Mittwoch', zeiten: '8:00–12:00 Uhr' }],
      },
    ],
  };

  const leistungen0 = {
    leistungen: [
      {
        slug: 'allergologie',
        navTitel: 'Allergologie',
        h1: 'Allergien erkennen und gezielt behandeln',
        lead: 'Heuschnupfen, Hausstaub oder Tierhaare: Allergien der oberen Atemwege sind weit verbreitet. Mit einer sorgfältigen Diagnostik lässt sich klären, worauf der Körper reagiert – und was wirklich hilft.',
        bild: '/images/allergologie.jpg',
        bildAlt: 'Pricktest am Unterarm',
        faq: [
          { frage: 'Ab welchem Alter ist ein Allergietest möglich?', antwort: 'Ein Pricktest ist in der Regel ab dem Schulalter gut möglich. Bei jüngeren Kindern kann eine Blutuntersuchung sinnvoller sein.' },
          { frage: 'Muss ich vor dem Test Medikamente absetzen?', antwort: 'Antiallergische Tabletten sollten einige Tage vorher pausiert werden. Bitte sprechen Sie das vorher ab.' },
        ],
      },
      {
        slug: 'schlafmedizin',
        navTitel: 'Schlafmedizin',
        h1: 'Schnarchen und nächtliche Atemaussetzer',
        lead: 'Lautes Schnarchen stört nicht nur den Schlaf anderer. Es kann auch ein Hinweis auf Atemaussetzer sein, die den Körper belasten.',
        bild: '/images/schlafmedizin.jpg',
        bildAlt: 'Ruhig schlafende Person',
        faq: [
          { frage: 'Wie läuft eine Schlafuntersuchung ab?', antwort: 'Sie erhalten ein kleines Messgerät für eine Nacht zu Hause.' },
        ],
      },
      {
        slug: 'kinder-hno',
        navTitel: 'Kinder-HNO',
        h1: 'HNO-Heilkunde für Kinder',
        lead: 'Kinder sind keine kleinen Erwachsenen. Untersuchungen erklären wir altersgerecht und nehmen uns Zeit.',
        bild: '/images/kinder-hno.jpg',
        bildAlt: 'Kind bei der Ohrenuntersuchung',
        faq: [],
      },
    ],
  };

  const impressum0 = `---
title: "Impressum"
stand: 2026-10-02
---
# Impressum

## Angaben gemäß § 5 DDG

Dr. med. Anne Jäger
Fachärztin für Hals-Nasen-Ohrenheilkunde
Königstraße 31
53115 Bonn

## Kontakt

E-Mail: kontakt@hnojaeger.de

## Berufsbezeichnung und berufsrechtliche Regelungen

Gesetzliche Berufsbezeichnung: Ärztin, verliehen in der Bundesrepublik Deutschland.

Zuständige Kammer: Ärztekammer Nordrhein, Tersteegenstraße 9, 40474 Düsseldorf

Es gelten die Berufsordnung der Ärztekammer Nordrhein sowie das Heilberufsgesetz NRW.

## Verbraucherstreitbeilegung

Wir sind nicht bereit oder verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.
`;

  const datenschutz0 = `---
title: "Datenschutzerklärung"
stand: 2026-10-02
---
# Datenschutzerklärung

Diese Website kommt ohne Cookies, ohne Analysewerkzeuge und ohne eingebundene Dienste von Dritten aus.

## Verantwortliche

Dr. med. Anne Jäger, Königstraße 31, 53115 Bonn, kontakt@hnojaeger.de

## Hosting

Die Website wird über Cloudflare ausgeliefert. Dabei werden technisch notwendige Verbindungsdaten kurzzeitig verarbeitet.
`;

  const json = (o) => JSON.stringify(o, null, 2) + '\n';
  const clone = (o) => JSON.parse(JSON.stringify(o));

  /* --- Zustand ------------------------------------------------------------ */
  let files = {};          // path → Inhalt
  const commits = [];      // neueste zuerst: { sha, date, author, summary, body, changes, snapshot }
  let headSha = '';
  let pendingConflict = false;
  let conflictUsed = false;

  const hex = (n = 40) => Array.from(crypto.getRandomValues(new Uint8Array(n / 2)), (b) => b.toString(16).padStart(2, '0')).join('');

  function commit(newFiles, { summary, author, date, body = '' }) {
    const changes = [];
    for (const [path, after] of Object.entries(newFiles)) {
      const before = path in files ? files[path] : null;
      if (before === after) continue;
      changes.push({ path, before, after });
    }
    for (const c of changes) { if (c.after === null) delete files[c.path]; else files[c.path] = c.after; }
    const sha = hex();
    commits.unshift({ sha, date, author, summary, body, changes, snapshot: { ...files } });
    headSha = sha;
    return sha;
  }

  function editJson(path, fn) {
    const o = JSON.parse(files[path]);
    fn(o);
    return json(o);
  }

  /* --- Verlauf vorbelegen -------------------------------------------------- */
  (function seed() {
    commit({
      'src/content/site.json': json(site0),
      'src/content/leistungen.json': json(leistungen0),
      'src/content/seiten/impressum.md': impressum0,
      'src/content/seiten/datenschutz.md': datenschutz0,
    }, { summary: 'Website-Inhalte in die Verwaltung übernommen', author: 'Agentur', date: '2026-11-02T09:12:00Z', body: 'Erste Fassung aller bearbeitbaren Inhalte.' });

    commit({
      'src/content/site.json': editJson('src/content/site.json', (o) => {
        o.taetigkeitsorte[1].sprechzeiten.push({ tage: 'Freitag', zeiten: '8:00–12:00 Uhr' });
      }),
    }, { summary: 'Sprechzeiten in Hennef um Freitag ergänzt', author: 'praxis@hnojaeger.de', date: '2026-11-10T15:40:00Z' });

    commit({
      'src/content/leistungen.json': editJson('src/content/leistungen.json', (o) => {
        o.leistungen[0].faq.push({ frage: 'Was ist eine Hyposensibilisierung?', antwort: 'Bei einer Hyposensibilisierung wird der Körper über einen längeren Zeitraum schrittweise an den Auslöser gewöhnt. Sie dauert meist drei Jahre.' });
      }),
    }, { summary: 'Häufige Fragen Allergologie: Frage zur Hyposensibilisierung ergänzt', author: 'praxis@hnojaeger.de', date: '2026-11-14T08:05:00Z' });

    commit({
      'src/content/seiten/impressum.md': files['src/content/seiten/impressum.md']
        .replace('Es gelten die Berufsordnung der Ärztekammer Nordrhein sowie das Heilberufsgesetz NRW.',
          'Es gelten die Berufsordnung für die nordrheinischen Ärztinnen und Ärzte sowie das Heilberufsgesetz NRW. Die Regelungen sind auf der Website der Ärztekammer Nordrhein einsehbar.')
        .replace('stand: 2026-10-02', 'stand: 2026-11-18'),
    }, { summary: 'Impressum: berufsrechtliche Regelungen präzisiert', author: 'Agentur', date: '2026-11-18T11:30:00Z' });

    commit({
      'src/content/site.json': editJson('src/content/site.json', (o) => {
        o.aktuellerHinweis = { aktiv: true, titel: 'Brückentag am 31.10.', text: 'Am Freitag, 31.10., finden keine Sprechstunden statt.' };
      }),
    }, { summary: 'Hinweis zum Brückentag eingetragen', author: 'praxis@hnojaeger.de', date: '2026-11-21T07:55:00Z' });

    commit({
      'src/content/site.json': editJson('src/content/site.json', (o) => {
        o.aktuellerHinweis = { aktiv: false, titel: '', text: '' };
      }),
      'src/content/leistungen.json': editJson('src/content/leistungen.json', (o) => {
        o.leistungen[1].lead = 'Lautes Schnarchen stört nicht nur den Schlaf der Partnerin oder des Partners. Es kann auch ein Hinweis auf nächtliche Atemaussetzer sein, die Herz und Kreislauf auf Dauer belasten.';
      }),
    }, { summary: 'Brückentag-Hinweis entfernt, Einleitung Schlafmedizin überarbeitet', author: 'praxis@hnojaeger.de', date: '2026-11-27T16:20:00Z' });

    commit({
      'src/content/leistungen.json': editJson('src/content/leistungen.json', (o) => {
        o.leistungen[2].bild = '/images/uploads/2026-12-kinder-untersuchung.jpg';
        o.leistungen[2].bildAlt = 'Ärztin untersucht lächelndes Kind mit dem Otoskop';
      }),
    }, { summary: 'Neues Bild für Kinder-HNO', author: 'praxis@hnojaeger.de', date: '2026-12-01T10:02:00Z', body: 'Bild hochgeladen und auf der Fachseite Kinder-HNO eingebunden.' });
  })();

  /* --- Hilfen ------------------------------------------------------------- */
  function respond(data, status = 200) {
    return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  }
  function htmlLogin() {
    return new Response('<!doctype html><html><head><title>Anmelden</title></head><body>Cloudflare Access</body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  }
  function delay(ms, signal) {
    return new Promise((resolve, reject) => {
      const abortErr = () => new DOMException('Abgebrochen', 'AbortError');
      if (signal && signal.aborted) { reject(abortErr()); return; }
      const t = setTimeout(resolve, ms);
      if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(abortErr()); }, { once: true });
    });
  }
  const withLabels = (changes) => changes.map((c) => {
    const m = fileMeta(c.path) || { label: c.path, kind: c.path.endsWith('.json') ? 'json' : 'markdown' };
    return { path: c.path, label: m.label, kind: m.kind, before: c.before, after: c.after };
  });
  function diffAgainstCurrent(newFiles) {
    const changes = [];
    for (const [path, after] of Object.entries(newFiles)) {
      const before = path in files ? files[path] : null;
      if (before !== after) changes.push({ path, before, after });
    }
    return withLabels(changes);
  }

  /* --- Vorschläge ---------------------------------------------------------- */
  function propose({ prompt, images }) {
    const p = String(prompt || '');
    const low = p.toLowerCase();
    if (!p.trim()) return respond({ error: 'Bitte beschreiben Sie, was geändert werden soll.' }, 400);
    if (low.includes('fehler')) return respond({ error: 'Der KI-Dienst ist gerade nicht erreichbar. Bitte versuchen Sie es in einigen Minuten erneut.' }, 502);
    if (low.includes('abgelaufen')) return htmlLogin();

    const out = {};
    const summary = [];
    let rueckfrage = null;

    if (/urlaub|geschlossen/.test(low)) {
      const answer = (/antwort:\s*([\s\S]+)$/i.exec(p) || [])[1];
      const vertretung = (/vertretung:\s*([^\n…]{4,})/i.exec(p) || [])[1];
      if (!answer && !vertretung) {
        rueckfrage = 'Wer übernimmt in dieser Zeit die Vertretung? Bitte nennen Sie Name, Anschrift und Telefonnummer der Vertretungspraxis – oder schreiben Sie „keine Vertretung“.';
      } else {
        const v = (answer || vertretung).trim().replace(/\s+/g, ' ');
        out['src/content/site.json'] = editJson('src/content/site.json', (o) => {
          o.aktuellerHinweis = {
            aktiv: true,
            titel: 'Praxis geschlossen vom 23.12. bis 02.01.',
            text: /^keine/i.test(v)
              ? 'Vom 23. Dezember bis einschließlich 2. Januar finden keine Sprechstunden statt. In dringenden Fällen wenden Sie sich bitte an den ärztlichen Bereitschaftsdienst unter 116 117.'
              : `Vom 23. Dezember bis einschließlich 2. Januar finden keine Sprechstunden statt. Die Vertretung übernimmt: ${v}.`,
          };
        });
        summary.push('Auf der Startseite erscheint ein Hinweis, dass die Praxis vom 23.12. bis 02.01. geschlossen ist, mit Angabe der Vertretung.');
      }
    }

    if (low.includes('impressum')) {
      out['src/content/seiten/impressum.md'] = files['src/content/seiten/impressum.md']
        .replace('Wir sind nicht bereit oder verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.',
          'Ich bin nicht verpflichtet und nicht bereit, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.')
        .replace(/stand: .*/, 'stand: 2026-12-03')
        .replace('## Kontakt\n\nE-Mail: kontakt@hnojaeger.de', '## Kontakt\n\nE-Mail: kontakt@hnojaeger.de\nTermine bitte über die jeweilige Praxis vereinbaren.');
      summary.push('Im Impressum wird der Satz zur Verbraucherstreitbeilegung in die Ich-Form gesetzt, ein Hinweis zur Terminvereinbarung ergänzt und das Datum „Stand“ aktualisiert.');
    }

    if ((images && images.length) || /foto|bild/.test(low)) {
      const img = (images && images[0]) || { path: '/images/uploads/2026-12-allergologie-neu.jpg', alt: 'Ärztin bespricht ein Testergebnis mit einer Patientin' };
      out['src/content/leistungen.json'] = editJson('src/content/leistungen.json', (o) => {
        o.leistungen[0].bild = img.path;
        o.leistungen[0].bildAlt = img.alt || 'Neues Bild für die Seite Allergologie';
      });
      summary.push('Die Seite Allergologie bekommt das neue Bild mit passender Bildbeschreibung.');
    }

    if (!rueckfrage && !Object.keys(out).length) {
      out['src/content/site.json'] = editJson('src/content/site.json', (o) => {
        o.taetigkeitsorte[0].sprechzeiten[1].zeiten = '14:00–17:30 Uhr';
        o.taetigkeitsorte[0].sprechzeiten.push({ tage: 'Freitag (nur nach Vereinbarung)', zeiten: '8:00–11:00 Uhr' });
      });
      out['src/content/leistungen.json'] = editJson('src/content/leistungen.json', (o) => {
        o.leistungen[0].lead = 'Heuschnupfen, Hausstaub oder Tierhaare: Allergien der oberen Atemwege sind sehr weit verbreitet. Eine sorgfältige Diagnostik klärt, worauf der Körper reagiert – und welche Behandlung im Alltag wirklich hilft.';
        o.leistungen[2].faq.push({ frage: 'Darf ein Elternteil bei der Untersuchung dabei sein?', antwort: 'Ja, selbstverständlich. Viele Kinder fühlen sich mit einer vertrauten Person an ihrer Seite deutlich sicherer.' });
      });
      summary.push('In Rodenkirchen endet die Donnerstagssprechstunde künftig um 17:30 Uhr, freitags gibt es Termine nach Vereinbarung. Die Einleitung zur Allergologie wird sprachlich geglättet, und bei Kinder-HNO kommt eine häufige Frage hinzu.');
    }

    if (low.includes('konflikt') && !conflictUsed) { pendingConflict = true; conflictUsed = true; }

    const changes = diffAgainstCurrent(out);
    return respond({
      baseSha: headSha,
      summary: rueckfrage ? 'Für diesen Auftrag fehlt noch eine Angabe.' : summary.join(' '),
      rueckfrage,
      changes,
    });
  }

  function publish({ baseSha, summary, changes }) {
    if (pendingConflict) {
      // Jemand anderes veröffentlicht „zwischendurch“
      pendingConflict = false;
      commit({
        'src/content/site.json': editJson('src/content/site.json', (o) => { o.praxis.email = 'praxis@hnojaeger.de'; }),
      }, { summary: 'E-Mail-Adresse geändert', author: 'Agentur', date: new Date(Date.now() - 60_000).toISOString() });
    }
    if (baseSha !== headSha) {
      return respond({ error: 'Die Inhalte wurden seit dem Vorschlag geändert. Bitte erstellen Sie den Vorschlag neu.' }, 409);
    }
    if (!Array.isArray(changes) || !changes.length) return respond({ error: 'Es wurden keine Änderungen übermittelt.' }, 400);
    const newFiles = {};
    for (const c of changes) {
      if (!fileMeta(c.path)) return respond({ error: `Die Datei „${c.path}“ darf nicht bearbeitet werden.` }, 400);
      newFiles[c.path] = c.after;
    }
    const sha = commit(newFiles, { summary: summary || 'Änderung über die Website-Verwaltung', author: 'praxis@hnojaeger.de', date: new Date().toISOString() });
    return respond({ commitSha: sha, commitUrl: `https://github.com/beispiel/hnojaeger/commit/${sha}` });
  }

  function restore({ sha }) {
    const c = commits.find((x) => x.sha === sha);
    if (!c) return respond({ error: 'Dieser Stand wurde nicht gefunden.' }, 404);
    const target = {};
    for (const path of new Set([...Object.keys(files), ...Object.keys(c.snapshot)])) {
      target[path] = path in c.snapshot ? c.snapshot[path] : null;
    }
    const d = new Date(c.date).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });
    return respond({
      baseSha: headSha,
      summary: `Stand vom ${d} Uhr wiederherstellen („${c.summary}“). Alle späteren Änderungen werden rückgängig gemacht.`,
      rueckfrage: null,
      changes: diffAgainstCurrent(target),
    });
  }

  /* --- Router -------------------------------------------------------------- */
  async function mockFetch(input, opts = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const method = (opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(opts.body) : {};
    const route = url.pathname;
    const signal = opts.signal;

    if (method === 'GET' && route === '/api/admin/me') { await delay(250, signal); return respond({ email: 'praxis@hnojaeger.de' }); }
    if (method === 'GET' && route === '/api/admin/files') { await delay(200, signal); return respond({ headSha, files: FILES }); }
    if (method === 'GET' && route === '/api/admin/history') {
      await delay(500, signal);
      const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10));
      const size = 3;
      const slice = commits.slice((page - 1) * size, page * size);
      return respond({
        entries: slice.map((c) => ({ sha: c.sha, date: c.date, author: c.author, summary: c.summary, files: c.changes.map((x) => x.path) })),
        hasMore: commits.length > page * size,
      });
    }
    const hm = /^\/api\/admin\/history\/([0-9a-f]+)$/.exec(route);
    if (method === 'GET' && hm) {
      await delay(450, signal);
      const c = commits.find((x) => x.sha === hm[1]);
      if (!c) return respond({ error: 'Dieser Eintrag wurde nicht gefunden.' }, 404);
      return respond({ sha: c.sha, date: c.date, author: c.author, summary: c.summary, body: c.body, changes: withLabels(c.changes) });
    }
    if (method === 'POST' && route === '/api/admin/propose') { await delay(3500, signal); return propose(body); }
    if (method === 'POST' && route === '/api/admin/publish') { await delay(1400, signal); return publish(body); }
    if (method === 'POST' && route === '/api/admin/restore') { await delay(1200, signal); return restore(body); }
    return respond({ error: `Unbekannte Adresse: ${method} ${route}` }, 404);
  }

  async function mockUpload(form, onProgress, signal) {
    const file = form.get('file');
    if (!file) return respond({ error: 'Es wurde keine Datei übermittelt.' }, 400);
    if (file.size > 15 * 1024 * 1024) return respond({ error: 'Das Bild ist zu groß (höchstens 15 MB).' }, 413);
    const steps = 12;
    for (let i = 1; i <= steps; i++) { await delay(110, signal); onProgress(i / steps); }
    await delay(400, signal);
    const slug = String(file.name).toLowerCase().replace(/\.[^.]+$/, '').normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'bild';
    const ext = file.type === 'image/png' ? 'png' : 'jpg';
    return respond({
      path: `/images/uploads/2026-12-${slug}.${ext}`,
      commitSha: hex(),
      altText: 'Heller Behandlungsraum mit Untersuchungsstuhl und Mikroskop',
    });
  }

  window.AdminMock = { fetch: mockFetch, upload: mockUpload };
})();
