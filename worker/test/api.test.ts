// Ablauftests fuer Veroeffentlichen, Historie, Wiederherstellen und Upload
// gegen ein kleines nachgebautes GitHub (im Speicher, kein Netzwerk).

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import * as api from "../api.ts";
import type { Env } from "../env.ts";

// ---------------------------------------------------------------------------
// Nachgebautes GitHub

type Files = Map<string, string>; // Pfad -> Inhalt (binaer als "base64:..." markiert)

let blobs: Map<string, string>;
let trees: Map<string, Files>;
let commits: Map<string, { tree: string; parents: string[]; message: string; author: { name: string; email: string; date: string } }>;
let head: string;
// Zaehler laeuft ueber alle Tests weiter: Der Worker cached Commits je SHA.
let seq = 0;
let refUpdates: number;
/** Wird vor dem naechsten Ref-Update ausgefuehrt (simuliert einen parallelen Push). */
let beforeRefUpdate: (() => void) | null;

const sha = (s: string) => createHash("sha1").update(s).digest("hex");

function putTree(files: Files): string {
  const id = sha(`tree${seq++}`);
  trees.set(id, new Map(files));
  for (const content of files.values()) blobs.set(sha(content), content);
  return id;
}

function putCommit(files: Files, message: string, parents: string[], email = "dev@example.org"): string {
  const id = sha(`commit${seq++}`);
  const date = new Date(Date.UTC(2026, 11, 1, 13, seq)).toISOString();
  commits.set(id, { tree: putTree(files), parents, message, author: { name: "Website-Admin", email, date } });
  return id;
}

function filesAt(commitSha: string): Files {
  return trees.get(commits.get(commitSha)!.tree)!;
}

function res(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function changedFiles(c: string) {
  const info = commits.get(c)!;
  const now = trees.get(info.tree)!;
  const before = info.parents[0] ? filesAt(info.parents[0]) : new Map<string, string>();
  const out = [];
  for (const p of new Set([...now.keys(), ...before.keys()])) {
    if (now.get(p) === before.get(p)) continue;
    out.push({
      filename: p,
      status: !before.has(p) ? "added" : !now.has(p) ? "removed" : "modified",
      sha: now.has(p) ? sha(now.get(p)!) : null,
    });
  }
  return out;
}

// Nachgebaute Claude-API: liefert vorbereitete Antworten als SSE-Stream.
let claudeReplies: { blocks: any[]; stop: string }[];
let claudeRequests: { headers: Headers; body: any }[];

function sse(reply: { blocks: any[]; stop: string }): Response {
  const events: any[] = [
    { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
  ];
  reply.blocks.forEach((b, index) => {
    if (b.type === "text") {
      events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
      // In zwei Stuecken streamen, wie die echte API.
      const mid = Math.floor(b.text.length / 2);
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text.slice(0, mid) } });
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text.slice(mid) } });
    } else {
      events.push({ type: "content_block_start", index, content_block: b });
    }
    events.push({ type: "content_block_stop", index });
  });
  events.push({ type: "message_delta", delta: { stop_reason: reply.stop, stop_sequence: null }, usage: { output_tokens: 5 } });
  events.push({ type: "message_stop" });
  const text = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname === "api.anthropic.com") {
    claudeRequests.push({ headers: new Headers(init?.headers as HeadersInit), body: JSON.parse(String(init?.body)) });
    const reply = claudeReplies.shift();
    if (!reply) return res(500, { type: "error", error: { type: "api_error", message: "keine Antwort vorbereitet" } });
    return sse(reply);
  }
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  const p = url.pathname.replace("/repos/praxis/site", "");
  let m: RegExpExecArray | null;

  if (method === "GET" && p === "/branches/main") {
    return res(200, { commit: { sha: head, commit: { tree: { sha: commits.get(head)!.tree } } } });
  }
  if (method === "GET" && (m = /^\/git\/commits\/(\w+)$/.exec(p))) {
    const c = commits.get(m[1]!);
    if (!c) return res(404, { message: "Not Found" });
    return res(200, { tree: { sha: c.tree }, parents: c.parents.map((s) => ({ sha: s })), author: c.author, message: c.message });
  }
  if (method === "GET" && (m = /^\/git\/trees\/(\w+)$/.exec(p))) {
    const t = trees.get(m[1]!);
    if (!t) return res(404, { message: "Not Found" });
    const tree = [...t.entries()].map(([path, content]) => ({ path, mode: "100644", type: "blob", sha: sha(content) }));
    return res(200, { tree, truncated: false });
  }
  if (method === "GET" && (m = /^\/git\/blobs\/(\w+)$/.exec(p))) {
    const content = blobs.get(m[1]!)!;
    const b64 = content.startsWith("base64:") ? content.slice(7) : Buffer.from(content, "utf-8").toString("base64");
    return res(200, { content: b64.replace(/(.{60})/g, "$1\n"), encoding: "base64" });
  }
  if (method === "POST" && p === "/git/blobs") {
    const content = body.encoding === "base64" ? `base64:${body.content}` : body.content;
    blobs.set(sha(content), content);
    return res(201, { sha: sha(content) });
  }
  if (method === "POST" && p === "/git/trees") {
    const files = new Map(trees.get(body.base_tree)!);
    const byBlob = new Map([...blobs.entries()]);
    for (const e of body.tree) {
      if (e.sha === null) files.delete(e.path);
      else files.set(e.path, byBlob.get(e.sha)!);
    }
    return res(201, { sha: putTree(files) });
  }
  if (method === "POST" && p === "/git/commits") {
    const id = sha(`commit${seq++}`);
    commits.set(id, { tree: body.tree, parents: body.parents, message: body.message, author: body.author });
    return res(201, { sha: id });
  }
  if (method === "PATCH" && p === "/git/refs/heads/main") {
    if (beforeRefUpdate) {
      const fn = beforeRefUpdate;
      beforeRefUpdate = null;
      fn();
    }
    refUpdates++;
    if (commits.get(body.sha)!.parents[0] !== head) return res(422, { message: "Update is not a fast forward" });
    head = body.sha;
    return res(200, {});
  }
  if (method === "GET" && p === "/commits") {
    const prefix = url.searchParams.get("path")!;
    const list = [];
    for (let c: string | undefined = head; c; c = commits.get(c)!.parents[0]) {
      if (changedFiles(c).some((f) => f.filename.startsWith(prefix + "/"))) list.push(c);
    }
    const page = Number(url.searchParams.get("page"));
    const per = Number(url.searchParams.get("per_page"));
    return res(
      200,
      list.slice((page - 1) * per, page * per).map((c) => {
        const info = commits.get(c)!;
        return { sha: c, commit: { message: info.message, author: info.author, committer: info.author }, parents: info.parents.map((s) => ({ sha: s })) };
      }),
    );
  }
  if (method === "GET" && (m = /^\/commits\/(\w+)$/.exec(p))) {
    const info = commits.get(m[1]!);
    if (!info) return res(422, { message: "No commit found" });
    return res(200, {
      sha: m[1],
      html_url: "",
      commit: { message: info.message, author: info.author, committer: info.author },
      parents: info.parents.map((s) => ({ sha: s })),
      files: changedFiles(m[1]!),
    });
  }
  throw new Error(`Unerwarteter Aufruf: ${method} ${url}`);
}

// ---------------------------------------------------------------------------

const env = {
  GITHUB_REPO: "praxis/site",
  GITHUB_BRANCH: "main",
  GITHUB_TOKEN: "test",
  ACCESS_TEAM_DOMAIN: "",
  ACCESS_AUD: "",
} as unknown as Env;
const user = { email: "anne@example.org" };

const SITE = JSON.stringify({ name: "Praxis Dr. Jäger", hinweis: "", telefon: "040 123" }, null, 2) + "\n";
const ALLERGO = JSON.stringify({ titel: "Allergologie", text: "Tests" }, null, 2) + "\n";
const KINDER = JSON.stringify({ titel: "Kinder-HNO", text: "Für Kinder" }, null, 2) + "\n";
const IMPRESSUM = "---\ntitle: Impressum\n---\n\nAngaben gemäß § 5 DDG\n";

function post(body: unknown): Request {
  return new Request("http://localhost/api/admin/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function call(p: Promise<Response>): Promise<{ status: number; data: any }> {
  try {
    const r = await p;
    return { status: r.status, data: await r.json() };
  } catch (err: any) {
    if (typeof err?.status === "number") return { status: err.status, data: { error: err.message, ...err.extra } };
    throw err;
  }
}

beforeEach(() => {
  blobs = new Map();
  trees = new Map();
  commits = new Map();
  refUpdates = 0;
  beforeRefUpdate = null;
  claudeReplies = [];
  claudeRequests = [];
  head = putCommit(
    new Map([
      ["src/content/site.json", SITE],
      ["src/content/leistungen/allergologie.json", ALLERGO],
      ["src/content/leistungen/kinder.json", KINDER],
      ["src/content/seiten/impressum.md", IMPRESSUM],
      ["src/content/README.md", "# Inhalte\n\nRegel: Telefonnummer nie ausgeben.\n"],
      ["src/content.config.ts", "export const collections = {};\n"],
      ["src/pages/index.astro", "---\n---\n"],
      ["src/assets/images/hero.jpg", "base64:AAAA"],
    ]),
    "Erster Stand",
    [],
  );
  globalThis.fetch = fakeFetch as typeof fetch;
});

describe("files", () => {
  it("listet nur Inhaltsdateien mit Bezeichnung", async () => {
    const { status, data } = await call(api.files(env));
    assert.equal(status, 200);
    assert.equal(data.headSha, head);
    assert.deepEqual(
      data.files.map((f: any) => [f.path, f.label, f.kind]),
      [
        ["src/content/leistungen/allergologie.json", "Leistungen › Allergologie", "json"],
        ["src/content/leistungen/kinder.json", "Leistungen › Kinder", "json"],
        ["src/content/seiten/impressum.md", "Seiten › Impressum", "markdown"],
        ["src/content/site.json", "Stammdaten", "json"],
      ],
    );
  });
});

describe("publish", () => {
  const newSite = SITE.replace('"hinweis": ""', '"hinweis": "Vom 23.12. bis 2.1. geschlossen – schöne Feiertage!"');

  it("committet auf main mit Autor, Trailer und Umlauten", async () => {
    const base = head;
    const { status, data } = await call(
      api.publish(post({ baseSha: base, summary: "Praxis über Weihnachten geschlossen.", changes: [{ path: "src/content/site.json", after: newSite }] }), env, user),
    );
    assert.equal(status, 200, JSON.stringify(data));
    assert.equal(head, data.commitSha);
    assert.equal(data.commitUrl, `https://github.com/praxis/site/commit/${data.commitSha}`);
    const c = commits.get(head)!;
    assert.deepEqual(c.parents, [base]);
    assert.equal(c.author.name, "Website-Admin");
    assert.equal(c.author.email, "anne@example.org");
    assert.equal(c.message, "Praxis über Weihnachten geschlossen.\n\nGeändert-über: Website-Admin\n");
    assert.equal(filesAt(head).get("src/content/site.json"), newSite);
    assert.equal(filesAt(head).get("src/pages/index.astro"), "---\n---\n");
  });

  it("setzt auf einen neuen Stand auf, wenn nur andere Dateien geaendert wurden", async () => {
    const base = head;
    const other = new Map(filesAt(head));
    other.set("src/content/leistungen/kinder.json", KINDER.replace("Für Kinder", "Für Kinder und Jugendliche"));
    head = putCommit(other, "Andere Änderung", [head]);
    const moved = head;
    const { status } = await call(
      api.publish(post({ baseSha: base, summary: "Hinweis.", changes: [{ path: "src/content/site.json", after: newSite }] }), env, user),
    );
    assert.equal(status, 200);
    assert.deepEqual(commits.get(head)!.parents, [moved]);
    assert.match(filesAt(head).get("src/content/leistungen/kinder.json")!, /Jugendliche/);
    assert.equal(filesAt(head).get("src/content/site.json"), newSite);
  });

  it("bricht mit 409 ab, wenn dieselbe Datei inzwischen geaendert wurde", async () => {
    const base = head;
    const other = new Map(filesAt(head));
    other.set("src/content/site.json", SITE.replace("040 123", "040 999"));
    head = putCommit(other, "Telefon", [head]);
    const { status, data } = await call(
      api.publish(post({ baseSha: base, summary: "Hinweis.", changes: [{ path: "src/content/site.json", after: newSite }] }), env, user),
    );
    assert.equal(status, 409);
    assert.equal(data.error, "Inzwischen wurde etwas geändert – bitte den Vorschlag neu erstellen.");
  });

  it("wiederholt einmal, wenn zwischen Pruefung und Ref-Update gepusht wurde", async () => {
    const base = head;
    beforeRefUpdate = () => {
      const other = new Map(filesAt(head));
      other.set("src/content/seiten/impressum.md", IMPRESSUM + "\nNachtrag\n");
      head = putCommit(other, "Parallel", [head]);
    };
    const { status } = await call(
      api.publish(post({ baseSha: base, summary: "Hinweis.", changes: [{ path: "src/content/site.json", after: newSite }] }), env, user),
    );
    assert.equal(status, 200);
    assert.equal(refUpdates, 2);
    assert.match(filesAt(head).get("src/content/seiten/impressum.md")!, /Nachtrag/);
    assert.equal(filesAt(head).get("src/content/site.json"), newSite);
  });

  it("lehnt Strukturaenderungen mit 422 ab und committet nichts", async () => {
    const before = head;
    const broken = JSON.stringify({ name: "Praxis", hinweis: "", telefon: 40123 });
    const { status, data } = await call(
      api.publish(post({ baseSha: head, summary: "x", changes: [{ path: "src/content/site.json", after: broken }] }), env, user),
    );
    assert.equal(status, 422);
    assert.match(data.error, /telefon/);
    assert.ok(Array.isArray(data.details));
    assert.equal(head, before);
  });

  it("lehnt Aenderungen ohne Wirkung ab", async () => {
    const { status } = await call(
      api.publish(post({ baseSha: head, summary: "x", changes: [{ path: "src/content/site.json", after: SITE }] }), env, user),
    );
    assert.equal(status, 400);
  });

  it("erlaubt Loeschen und Neuanlage in Sammlungen", async () => {
    const neu = JSON.stringify({ titel: "Schlafmedizin", text: "Schnarchen" }, null, 2) + "\n";
    const { status, data } = await call(
      api.publish(
        post({
          baseSha: head,
          summary: "Schlafmedizin statt Kinder-HNO.",
          changes: [
            { path: "src/content/leistungen/kinder.json", after: null },
            { path: "src/content/leistungen/schlafmedizin.json", after: neu },
          ],
        }),
        env,
        user,
      ),
    );
    assert.equal(status, 200, JSON.stringify(data));
    assert.equal(filesAt(head).has("src/content/leistungen/kinder.json"), false);
    assert.equal(filesAt(head).get("src/content/leistungen/schlafmedizin.json"), neu);
  });
});

describe("history, detail, restore", () => {
  async function publishSite(after: string, summary: string) {
    const { status } = await call(
      api.publish(post({ baseSha: head, summary, changes: [{ path: "src/content/site.json", after }] }), env, user),
    );
    assert.equal(status, 200);
  }

  it("zeigt Admin-Commits mit Dateien und stellt alte Staende wieder her", async () => {
    const first = head;
    await publishSite(SITE.replace('"hinweis": ""', '"hinweis": "Urlaub"'), "Urlaubshinweis eingetragen.");
    const second = head;
    await publishSite(SITE.replace("040 123", "040 456"), "Neue Telefonnummer.");

    const hist = await call(api.history(env, new URL("http://x/api/admin/history?page=1")));
    assert.equal(hist.status, 200);
    assert.equal(hist.data.hasMore, false);
    assert.deepEqual(
      hist.data.entries.map((e: any) => e.summary),
      ["Neue Telefonnummer.", "Urlaubshinweis eingetragen.", "Erster Stand"],
    );
    assert.equal(hist.data.entries[0].author, "anne@example.org");
    assert.deepEqual(hist.data.entries[0].files, ["src/content/site.json"]);

    const detail = await call(api.historyDetail(env, second));
    assert.equal(detail.status, 200);
    assert.equal(detail.data.summary, "Urlaubshinweis eingetragen.");
    assert.equal(detail.data.body, "");
    assert.equal(detail.data.changes.length, 1);
    assert.equal(detail.data.changes[0].before, SITE);
    assert.match(detail.data.changes[0].after, /Urlaub/);
    assert.equal(detail.data.changes[0].label, "Stammdaten");

    const missing = await call(api.historyDetail(env, "0".repeat(40)));
    assert.equal(missing.status, 404);

    const restored = await call(api.restore(post({ sha: first }), env));
    assert.equal(restored.status, 200);
    assert.equal(restored.data.baseSha, head);
    assert.equal(restored.data.rueckfrage, null);
    assert.match(restored.data.summary, /^Stand vom \d\d\.\d\d\.2026, \d\d:\d\d wiederhergestellt$/);
    assert.deepEqual(restored.data.changes.map((c: any) => [c.path, c.after]), [["src/content/site.json", SITE]]);

    // Der Wiederherstellungs-Vorschlag laesst sich normal veroeffentlichen.
    const pub = await call(
      api.publish(
        post({ baseSha: restored.data.baseSha, summary: restored.data.summary, changes: restored.data.changes }),
        env,
        user,
      ),
    );
    assert.equal(pub.status, 200);
    assert.equal(filesAt(head).get("src/content/site.json"), SITE);

    const again = await call(api.restore(post({ sha: first }), env));
    assert.equal(again.data.changes.length, 0);
    assert.ok(again.data.rueckfrage);
  });

  it("paginiert mit hasMore", async () => {
    for (let i = 0; i < 22; i++) await publishSite(SITE.replace("040 123", `040 ${i}`), `Nummer ${i}.`);
    const p1 = await call(api.history(env, new URL("http://x/?page=1")));
    assert.equal(p1.data.entries.length, 20);
    assert.equal(p1.data.hasMore, true);
    assert.equal(p1.data.entries[0].summary, "Nummer 21.");
    const p2 = await call(api.history(env, new URL("http://x/?page=2")));
    assert.equal(p2.data.entries.length, 3);
    assert.equal(p2.data.hasMore, false);
  });
});

describe("upload", () => {
  it("committet das Bild sofort und liefert Pfad, auch ohne Alt-Text", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const form = new FormData();
    form.append("file", new File([png], "Wartezimmer Neu.PNG", { type: "image/png" }));
    const req = new Request("http://localhost/api/admin/upload", { method: "POST", body: form });
    const { status, data } = await call(api.upload(req, env, user));
    assert.equal(status, 200, JSON.stringify(data));
    assert.match(data.path, /^src\/assets\/images\/uploads\/\d{4}-\d{2}-wartezimmer-neu\.png$/);
    assert.equal(data.commitSha, head);
    assert.equal(data.altText, ""); // kein API-Schluessel im Test -> leer statt Fehler
    assert.match(commits.get(head)!.message, /^Bild hochgeladen: \d{4}-\d{2}-wartezimmer-neu\.png\n\nGeändert-über: Website-Admin\n$/);
    assert.equal(filesAt(head).get(data.path), `base64:${Buffer.from(png).toString("base64")}`);

    // Zweiter Upload mit gleichem Namen ueberschreibt nichts.
    const form2 = new FormData();
    form2.append("file", new File([png], "Wartezimmer Neu.PNG", { type: "image/png" }));
    const second = await call(api.upload(new Request("http://localhost/x", { method: "POST", body: form2 }), env, user));
    assert.match(second.data.path, /wartezimmer-neu-2\.png$/);
  });
});

describe("propose", () => {
  const envWithKey = { ...env, ANTHROPIC_API_KEY: "sk-test" } as Env;
  const reply = (obj: unknown, stop = "end_turn") => ({ blocks: [{ type: "text", text: JSON.stringify(obj) }], stop });
  const newSite = SITE.replace('"hinweis": ""', '"hinweis": "Vom 23.12.2026 bis 2.1.2027 geschlossen."');

  it("sendet Modell, Fallback, Schema und Cache-Grenze und liefert die Aenderungen", async () => {
    claudeReplies.push(reply({
      summary: "Praxis ist vom 23.12.2026 bis 2.1.2027 geschlossen.",
      rueckfrage: "",
      // ohne abschliessenden Zeilenumbruch: wird wie im Original ergaenzt
      edits: [{ path: "src/content/site.json", newContent: newSite.trimEnd() }],
    }));
    const { status, data } = await call(api.propose(post({ prompt: "Vom 23.12. bis 2.1. ist die Praxis geschlossen" }), envWithKey));
    assert.equal(status, 200, JSON.stringify(data));
    assert.equal(data.baseSha, head);
    assert.equal(data.rueckfrage, null);
    assert.equal(data.summary, "Praxis ist vom 23.12.2026 bis 2.1.2027 geschlossen.");
    assert.deepEqual(data.changes, [{ path: "src/content/site.json", label: "Stammdaten", kind: "json", before: SITE, after: newSite }]);

    const req = claudeRequests[0]!;
    assert.equal(req.body.model, "claude-opus-5-5");
    assert.equal(req.body.stream, true);
    assert.equal(req.body.fallbacks, "default");
    assert.equal(req.body.betas, undefined);
    assert.match(req.headers.get("anthropic-beta") ?? "", /server-side-fallback-2026-07-01/);
    assert.equal(req.body.output_config.format.type, "json_schema");
    assert.equal(req.body.thinking.type, "adaptive");
    assert.equal(req.body.thinking.budget_tokens, undefined);
    assert.equal(req.body.system.length, 3);
    assert.equal(req.body.system[0].cache_control, undefined);
    assert.deepEqual(req.body.system[1].cache_control, { type: "ephemeral" });
    assert.match(req.body.system[1].text, /<referenz pfad="src\/content\/README.md">[\s\S]*Telefonnummer nie ausgeben/);
    assert.match(req.body.system[1].text, /<referenz pfad="src\/content.config.ts">/);
    assert.doesNotMatch(req.body.system[1].text, /<datei pfad="src\/content\/README.md"/);
    assert.match(req.body.system[1].text, /<datei pfad="src\/content\/site.json" bezeichnung="Stammdaten">/);
    assert.match(req.body.system[2].text, /^Heute ist \w+, \d+\. \w+ \d{4}/);
    assert.equal(req.body.messages.at(-1).role, "user");
  });

  it("wiederholt einmal mit den Fehlern, wenn der erste Vorschlag ungueltig ist", async () => {
    const broken = JSON.stringify({ name: "Praxis", hinweis: 1, telefon: "040 123" });
    claudeReplies.push(reply({ summary: "x", rueckfrage: "", edits: [{ path: "src/content/site.json", newContent: broken }] }));
    claudeReplies.push(reply({ summary: "Hinweis eingetragen.", rueckfrage: "", edits: [{ path: "src/content/site.json", newContent: newSite }] }));
    const { status, data } = await call(api.propose(post({ prompt: "Hinweis" }), envWithKey));
    assert.equal(status, 200, JSON.stringify(data));
    assert.equal(data.changes.length, 1);
    assert.equal(claudeRequests.length, 2);
    assert.match(claudeRequests[1]!.body.messages[0].content, /war ungültig[\s\S]*hinweis/);
  });

  it("gibt nach zwei ungueltigen Vorschlaegen 422 zurueck", async () => {
    const bad = { summary: "x", rueckfrage: "", edits: [{ path: "src/pages/index.astro", newContent: "x" }] };
    claudeReplies.push(reply(bad), reply(bad));
    const { status, data } = await call(api.propose(post({ prompt: "Hinweis" }), envWithKey));
    assert.equal(status, 422);
    assert.match(data.error, /keinen gültigen Vorschlag/);
  });

  it("liefert Rueckfragen ohne Aenderungen", async () => {
    claudeReplies.push(reply({ summary: "Frage zu Sprechzeiten.", rueckfrage: "Welche Tage genau?", edits: [{ path: "src/content/site.json", newContent: newSite }] }));
    const { data } = await call(api.propose(post({ prompt: "Andere Zeiten" }), envWithKey));
    assert.equal(data.rueckfrage, "Welche Tage genau?");
    assert.deepEqual(data.changes, []);
  });

  it("meldet Ablehnung und abgeschnittene Antworten verstaendlich", async () => {
    claudeReplies.push({ blocks: [], stop: "refusal" });
    assert.equal((await call(api.propose(post({ prompt: "x" }), envWithKey))).status, 422);
    claudeReplies.push({ blocks: [{ type: "text", text: '{"summary":"' }], stop: "max_tokens" });
    const cut = await call(api.propose(post({ prompt: "x" }), envWithKey));
    assert.equal(cut.status, 502);
    assert.match(cut.data.error, /zu lang/);
  });

  it("setzt den Text nach einem Modellwechsel mitten in der Antwort zusammen", async () => {
    const full = JSON.stringify({ summary: "Hinweis eingetragen.", rueckfrage: "", edits: [{ path: "src/content/site.json", newContent: newSite }] });
    claudeReplies.push({
      blocks: [
        { type: "text", text: full.slice(0, 30) },
        { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-opus-4-8" }, trigger: { type: "refusal", category: null } },
        { type: "text", text: full.slice(30) },
      ],
      stop: "end_turn",
    });
    const { status, data } = await call(api.propose(post({ prompt: "Hinweis" }), envWithKey));
    assert.equal(status, 200, JSON.stringify(data));
    assert.equal(data.changes[0].after, newSite);
  });

  it("prueft hochgeladene Bilder und gibt Claude relative Pfade mit", async () => {
    const missing = await call(api.propose(post({ prompt: "Bild", images: [{ path: "src/assets/images/uploads/2026-12-fehlt.jpg" }] }), envWithKey));
    assert.equal(missing.status, 400);
    claudeReplies.push(reply({ summary: "x", rueckfrage: "Wo soll das Bild hin?", edits: [] }));
    await call(api.propose(post({ prompt: "Bild", images: [{ path: "src/assets/images/hero.jpg", alt: "Empfang" }] }), envWithKey));
    const text = claudeRequests[0]!.body.messages[0].content;
    assert.match(text, /aus src\/content\/leistungen\/: \.\.\/\.\.\/assets\/images\/hero\.jpg/);
    assert.match(text, /Empfang/);
  });
});
