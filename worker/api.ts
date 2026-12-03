// Die Admin-Endpunkte. Vertrag (Namen und Formen) ist mit dem Admin-UI in
// public/admin/ abgestimmt - Aenderungen hier nur gemeinsam mit dem UI.

import type { User } from "./auth.ts";
import {
  describeImage,
  requestEdits,
  type ContentFile,
  type ContextFile,
  type Proposal,
  type ProposalImage,
} from "./claude.ts";
import type { Env } from "./env.ts";
import { GitHub, GitHubError, type NewTreeEntry } from "./github.ts";
import {
  COMMIT_AUTHOR_NAME,
  CONTENT_PREFIX,
  UPLOAD_PREFIX,
  buildCommitMessage,
  bytesToBase64,
  formatBerlinDateTime,
  formatBerlinLongDate,
  kindOf,
  labelFor,
  parseCommitMessage,
  relativePath,
  sniffImageMime,
  uploadPathFor,
  type FileKind,
} from "./helpers.ts";
import { HttpError, SHA_RE, json, readJson } from "./http.ts";
import { commitToMain, contentFiles, loadAt, loadHead, loadSnapshot, readFiles, type Snapshot } from "./repo.ts";
import {
  isContentPath,
  isUploadPath,
  siblingTemplatePath,
  validateChange,
  validateChangeSet,
  type ChangeInput,
} from "./validate.ts";

interface Change {
  path: string;
  label: string;
  kind: FileKind;
  before: string | null;
  after: string | null;
}

const MAX_PROMPT = 4000;
const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;
// Claude akzeptiert Bilder bis 5 MB (base64); darueber gibt es keinen Alt-Text-Vorschlag.
const MAX_VISION_BYTES = Math.floor((5 * 1024 * 1024 * 3) / 4);
const HISTORY_PAGE_SIZE = 20;
// Nur-Lese-Kontext fuer Claude, falls vorhanden: Redaktionsregeln und Schema.
const CONTEXT_PATHS = ["src/content/README.md", "src/content.config.ts"];

function toChange(path: string, before: string | null, after: string | null): Change {
  return { path, label: labelFor(path), kind: kindOf(path), before, after };
}

function errorList(errors: string[], max = 6): string {
  const shown = errors.slice(0, max).join(" ");
  return errors.length > max ? `${shown} (und ${errors.length - max} weitere)` : shown;
}

// ---------------------------------------------------------------------------

export function me(user: User): Response {
  return json({ email: user.email });
}

export async function files(env: Env): Promise<Response> {
  const gh = new GitHub(env);
  const head = await loadHead(gh);
  return json({ headSha: head.commitSha, files: contentFiles(head) });
}

// ---------------------------------------------------------------------------
// Vorschlag erstellen

/** Wendet Claudes Edits auf den Stand an und prueft sie wie beim Veroeffentlichen. */
function evaluateProposal(
  proposal: Proposal,
  head: Snapshot,
  contents: Map<string, string | null>,
): { changes: Change[]; errors: string[] } {
  const existing = new Set(head.blobs.keys());
  const changes: Change[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const edit of proposal.edits) {
    if (seen.has(edit.path)) {
      errors.push(`„${edit.path}“ ist doppelt enthalten.`);
      continue;
    }
    seen.add(edit.path);
    const before = contents.get(edit.path) ?? null;
    let after = edit.newContent;
    // Abschliessenden Zeilenumbruch wie im Original halten - sonst zeigt die
    // Vorschau eine "Aenderung", die niemand gemacht hat.
    if (before !== null && before.endsWith("\n") && !after.endsWith("\n")) after += "\n";
    if (before === after) continue;
    const templatePath = before === null ? siblingTemplatePath(edit.path, contents.keys()) : null;
    const template = templatePath ? (contents.get(templatePath) ?? null) : null;
    const problems = validateChange(edit.path, after, { before, template, existingPaths: existing });
    if (problems.length > 0) errors.push(...problems);
    else changes.push(toChange(edit.path, before, after));
  }
  return { changes, errors };
}

export async function propose(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt) throw new HttpError(400, "Bitte beschreiben Sie die gewünschte Änderung.");
  if (prompt.length > MAX_PROMPT) {
    throw new HttpError(400, `Die Beschreibung ist zu lang (höchstens ${MAX_PROMPT} Zeichen).`);
  }
  const rawImages = body.images ?? [];
  if (!Array.isArray(rawImages) || rawImages.length > 10) {
    throw new HttpError(400, "Ungültige Bilderliste (höchstens 10 Bilder).");
  }

  const gh = new GitHub(env);
  const head = await loadHead(gh);
  const fileList = contentFiles(head);
  if (fileList.length === 0) throw new HttpError(500, "Im Repository wurden keine Inhaltsdateien gefunden.");

  // Bilder muessen im Repo liegen (also vorher hochgeladen worden sein).
  const contentDirs = [...new Set(fileList.map((f) => f.path.slice(0, f.path.lastIndexOf("/") + 1)))].sort();
  const images: ProposalImage[] = rawImages.map((raw: unknown) => {
    const img = raw as { path?: unknown; alt?: unknown } | null;
    const path = typeof img?.path === "string" ? img.path : "";
    if (!(isUploadPath(path) || path.startsWith("src/assets/images/")) || !head.blobs.has(path)) {
      throw new HttpError(400, `Das Bild „${path}“ wurde nicht gefunden. Bitte erneut hochladen.`);
    }
    const alt = typeof img?.alt === "string" ? img.alt.trim().slice(0, 300) : undefined;
    return {
      path,
      alt: alt || undefined,
      relative: contentDirs.map((dir) => ({ from: dir, path: relativePath(`${dir}x.json`, path) })),
    };
  });

  const contextPaths = CONTEXT_PATHS.filter((p) => head.blobs.has(p));
  const [contents, contextContents] = await Promise.all([
    readFiles(gh, head, fileList.map((f) => f.path)),
    readFiles(gh, head, contextPaths),
  ]);
  const files: ContentFile[] = fileList.map((f) => ({ ...f, content: contents.get(f.path) ?? "" }));
  const context: ContextFile[] = contextPaths.map((p) => ({ path: p, content: contextContents.get(p) ?? "" }));
  const today = formatBerlinLongDate(new Date());

  let proposal = await requestEdits(env, { files, context, prompt, images, today });
  let result = proposal.rueckfrage ? { changes: [], errors: [] } : evaluateProposal(proposal, head, contents);
  if (result.errors.length > 0) {
    // Ein zweiter Versuch mit den konkreten Fehlern behebt Ausrutscher meist.
    console.warn("Vorschlag ungueltig, zweiter Versuch:", result.errors.length, "Fehler");
    proposal = await requestEdits(env, { files, context, prompt, images, today, retryNote: result.errors.join("\n") });
    result = proposal.rueckfrage ? { changes: [], errors: [] } : evaluateProposal(proposal, head, contents);
    if (result.errors.length > 0) {
      throw new HttpError(
        422,
        `Der KI-Assistent hat keinen gültigen Vorschlag erstellt. Bitte die Änderung anders formulieren. Details: ${errorList(result.errors)}`,
        { details: result.errors },
      );
    }
  }

  let rueckfrage: string | null = proposal.rueckfrage || null;
  if (!rueckfrage && result.changes.length === 0) {
    rueckfrage =
      "Ich habe keine Stelle gefunden, an der sich dafür etwas ändern müsste. Können Sie genauer beschreiben, was auf der Website geändert werden soll?";
  }
  return json({
    baseSha: head.commitSha,
    summary: proposal.summary,
    rueckfrage,
    changes: rueckfrage ? [] : result.changes,
  });
}

// ---------------------------------------------------------------------------
// Veroeffentlichen

export async function publish(request: Request, env: Env, user: User): Promise<Response> {
  const body = await readJson(request);
  const baseSha = typeof body.baseSha === "string" ? body.baseSha.toLowerCase() : "";
  if (!SHA_RE.test(baseSha)) throw new HttpError(400, "Ausgangsstand (baseSha) fehlt oder ist ungültig.");
  const summary = typeof body.summary === "string" ? body.summary.trim() : "";
  if (!summary) throw new HttpError(400, "Bitte eine kurze Beschreibung der Änderung angeben.");
  if (summary.length > 2000) throw new HttpError(400, "Die Beschreibung ist zu lang.");
  const setErrors = validateChangeSet(body.changes);
  if (setErrors.length > 0) {
    throw new HttpError(400, `Die Änderungen sind ungültig: ${errorList(setErrors)}`, { details: setErrors });
  }
  const changes = (body.changes as ChangeInput[]).map((c) => ({ path: c.path, after: c.after }));

  const gh = new GitHub(env);
  let base: Snapshot | null = null;
  const blobShas = new Map<string, string>(); // Inhalt -> Blob-SHA, ueber Wiederholungen hinweg

  const result = await commitToMain(gh, user.email, async (head) => {
    if (!base) {
      try {
        base = baseSha === head.commitSha ? head : await loadAt(gh, baseSha);
      } catch (err) {
        if (err instanceof GitHubError && (err.status === 404 || err.status === 422)) {
          throw new HttpError(409, "Inzwischen wurde etwas geändert – bitte den Vorschlag neu erstellen.");
        }
        throw err;
      }
    }
    // Wurde eine der betroffenen Dateien seit dem Vorschlag geaendert, wuerden
    // wir fremde Aenderungen ueberschreiben -> abbrechen. Andere Dateien
    // duerfen sich geaendert haben; dann setzt der Commit auf dem neuen Stand auf.
    for (const c of changes) {
      if (base.blobs.get(c.path)?.sha !== head.blobs.get(c.path)?.sha) {
        throw new HttpError(409, "Inzwischen wurde etwas geändert – bitte den Vorschlag neu erstellen.");
      }
    }

    const existing = new Set(head.blobs.keys());
    const templatePaths = changes
      .filter((c) => !head.blobs.has(c.path))
      .map((c) => siblingTemplatePath(c.path, existing))
      .filter((p): p is string => p !== null);
    const current = await readFiles(gh, head, [...changes.map((c) => c.path), ...templatePaths]);

    const errors: string[] = [];
    const effective: ChangeInput[] = [];
    for (const c of changes) {
      const before = current.get(c.path) ?? null;
      if (before === c.after) continue;
      const templatePath = before === null ? siblingTemplatePath(c.path, existing) : null;
      const template = templatePath ? (current.get(templatePath) ?? null) : null;
      errors.push(...validateChange(c.path, c.after, { before, template, existingPaths: existing }));
      effective.push(c);
    }
    if (errors.length > 0) {
      throw new HttpError(422, `Die Änderungen sind ungültig: ${errorList(errors)}`, { details: errors });
    }
    if (effective.length === 0) {
      throw new HttpError(400, "Keine Änderungen zum Veröffentlichen – die Inhalte sind bereits auf diesem Stand.");
    }

    const entries: NewTreeEntry[] = await Promise.all(
      effective.map(async (c): Promise<NewTreeEntry> => {
        if (c.after === null) return { path: c.path, mode: "100644", type: "blob", sha: null };
        let sha = blobShas.get(c.after);
        if (!sha) {
          sha = await gh.createBlob(c.after, "utf-8");
          blobShas.set(c.after, sha);
        }
        return { path: c.path, mode: "100644", type: "blob", sha };
      }),
    );
    return { message: buildCommitMessage(summary), entries };
  });
  return json(result);
}

// ---------------------------------------------------------------------------
// Historie

function displayAuthor(author: { name: string; email: string } | null | undefined): string {
  if (!author) return "";
  // Admin-Commits tragen immer denselben Namen; interessant ist, wer es war.
  return author.name === COMMIT_AUTHOR_NAME ? author.email : author.name;
}

export async function history(env: Env, url: URL): Promise<Response> {
  const pageParam = Number(url.searchParams.get("page") ?? "1");
  const page = Number.isInteger(pageParam) && pageParam >= 1 && pageParam <= 50 ? pageParam : 1;
  const need = page * HISTORY_PAGE_SIZE + 1;
  const gh = new GitHub(env);

  // Die GitHub-API filtert nur nach einem Pfad - also beide Listen holen und mischen.
  const perPage = 100;
  async function collect(path: string) {
    const items = [];
    for (let p = 1; ; p++) {
      const batch = await gh.listCommits(path, p, perPage);
      items.push(...batch);
      if (batch.length < perPage || items.length >= need) break;
    }
    return items;
  }
  const [contentCommits, uploadCommits] = await Promise.all([
    collect(CONTENT_PREFIX.replace(/\/$/, "")),
    collect(UPLOAD_PREFIX.replace(/\/$/, "")),
  ]);
  const bySha = new Map<string, (typeof contentCommits)[number]>();
  for (const c of [...contentCommits, ...uploadCommits]) bySha.set(c.sha, c);
  const sorted = [...bySha.values()].sort((a, b) =>
    (b.commit.committer?.date ?? "").localeCompare(a.commit.committer?.date ?? ""),
  );
  const pageItems = sorted.slice((page - 1) * HISTORY_PAGE_SIZE, page * HISTORY_PAGE_SIZE);

  // Die Commit-Liste enthaelt keine Dateien; je Eintrag ein Detailabruf (wird zwischengespeichert).
  const details = await Promise.all(pageItems.map((c) => gh.getCommit(c.sha)));
  const entries = pageItems.map((c, i) => ({
    sha: c.sha,
    date: c.commit.author?.date ?? c.commit.committer?.date ?? "",
    author: displayAuthor(c.commit.author),
    summary: parseCommitMessage(c.commit.message).summary,
    files: (details[i]!.files ?? [])
      .map((f) => f.filename)
      .filter((p) => isContentPath(p) || isUploadPath(p)),
  }));
  return json({ entries, hasMore: sorted.length > page * HISTORY_PAGE_SIZE });
}

export async function historyDetail(env: Env, sha: string): Promise<Response> {
  const gh = new GitHub(env);
  let detail;
  try {
    detail = await gh.getCommit(sha);
  } catch (err) {
    if (err instanceof GitHubError && (err.status === 404 || err.status === 422)) {
      throw new HttpError(404, "Diesen Stand gibt es nicht.");
    }
    throw err;
  }
  const relevant = (detail.files ?? []).filter(
    (f) => isContentPath(f.filename) || (f.previous_filename && isContentPath(f.previous_filename)),
  );
  const parentSha = detail.parents[0]?.sha;
  const parent = parentSha && relevant.length > 0 ? await loadAt(gh, parentSha) : null;

  const changes: Change[] = await Promise.all(
    relevant.map(async (f) => {
      const beforePath = f.previous_filename ?? f.filename;
      const beforeEntry = f.status === "added" ? undefined : parent?.blobs.get(beforePath);
      const before = beforeEntry ? await gh.getBlobText(beforeEntry.sha) : null;
      const after = f.status === "removed" || !f.sha ? null : await gh.getBlobText(f.sha);
      return toChange(f.filename, before, after);
    }),
  );
  const { summary, body } = parseCommitMessage(detail.commit.message);
  return json({
    sha: detail.sha,
    date: detail.commit.author?.date ?? detail.commit.committer?.date ?? "",
    author: displayAuthor(detail.commit.author),
    summary,
    body,
    changes,
  });
}

// ---------------------------------------------------------------------------
// Wiederherstellen (nur Vorschlag - veroeffentlicht wird ueber /publish)

export async function restore(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const sha = typeof body.sha === "string" ? body.sha.toLowerCase() : "";
  if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new HttpError(400, "Ungültiger Stand (sha).");

  const gh = new GitHub(env);
  const head = await loadHead(gh);
  let target: Snapshot;
  let targetDate: string;
  try {
    const commit = await gh.getCommitTree(sha);
    targetDate = commit.date;
    target = await loadSnapshot(gh, sha, commit.treeSha);
  } catch (err) {
    if (err instanceof GitHubError && (err.status === 404 || err.status === 422)) {
      throw new HttpError(404, "Diesen Stand gibt es nicht.");
    }
    throw err;
  }

  const paths = [...new Set([...head.blobs.keys(), ...target.blobs.keys()])].filter(isContentPath).sort();
  const differing = paths.filter((p) => head.blobs.get(p)?.sha !== target.blobs.get(p)?.sha);
  const existing = new Set(head.blobs.keys());
  const templatePaths = differing
    .filter((p) => !head.blobs.has(p))
    .map((p) => siblingTemplatePath(p, existing))
    .filter((p): p is string => p !== null);
  const [current, old] = await Promise.all([
    readFiles(gh, head, [...differing, ...templatePaths]),
    readFiles(gh, target, differing),
  ]);

  const changes: Change[] = [];
  const errors: string[] = [];
  for (const p of differing) {
    const before = current.get(p) ?? null;
    const after = old.get(p) ?? null;
    const templatePath = before === null ? siblingTemplatePath(p, existing) : null;
    const template = templatePath ? (current.get(templatePath) ?? null) : null;
    errors.push(...validateChange(p, after, { before, template, existingPaths: existing }));
    changes.push(toChange(p, before, after));
  }
  if (errors.length > 0) {
    throw new HttpError(
      422,
      `Dieser Stand lässt sich nicht automatisch wiederherstellen, weil sich der Aufbau der Inhalte seitdem geändert hat. Details: ${errorList(errors)}`,
      { details: errors },
    );
  }
  return json({
    baseSha: head.commitSha,
    summary: `Stand vom ${formatBerlinDateTime(new Date(targetDate))} wiederhergestellt`,
    rueckfrage: changes.length === 0 ? "Die Inhalte entsprechen bereits diesem Stand." : null,
    changes,
  });
}

// ---------------------------------------------------------------------------
// Bild hochladen

export async function upload(request: Request, env: Env, user: User): Promise<Response> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_UPLOAD_BYTES + 64 * 1024) throw new HttpError(413, "Das Bild ist zu groß (höchstens 6 MB).");
  if (!(request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    throw new HttpError(415, "Bitte das Bild als Formular-Upload (Feld „file“) senden.");
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new HttpError(400, "Der Upload konnte nicht gelesen werden.");
  }
  const file = form.get("file");
  if (!file || typeof file === "string") throw new HttpError(400, "Es wurde kein Bild übermittelt (Feld „file“).");
  if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, "Das Bild ist zu groß (höchstens 6 MB).");
  if (file.size === 0) throw new HttpError(400, "Die Bilddatei ist leer.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImageMime(bytes) as "image/jpeg" | "image/png" | "image/webp" | null;
  if (!mime) throw new HttpError(415, "Nur JPEG-, PNG- oder WebP-Bilder sind erlaubt.");
  const base64 = bytesToBase64(bytes);

  const gh = new GitHub(env);
  const now = new Date();
  let path = "";
  let blobSha: string | null = null;
  const { commitSha } = await commitToMain(gh, user.email, async (head) => {
    path = uploadPathFor(file.name || "bild", mime, now, new Set(head.blobs.keys()));
    blobSha ??= await gh.createBlob(base64, "base64");
    const name = path.slice(UPLOAD_PREFIX.length);
    return {
      message: buildCommitMessage(`Bild hochgeladen: ${name}`),
      entries: [{ path, mode: "100644", type: "blob", sha: blobSha }],
    };
  });

  // Das Bild ist bereits gespeichert; scheitert nur der Alt-Text, soll der
  // Upload nicht als Fehler erscheinen - das Feld bleibt dann leer.
  let altText = "";
  if (bytes.length <= MAX_VISION_BYTES) {
    try {
      altText = await describeImage(env, base64, mime);
    } catch (err) {
      console.warn("Alt-Text fehlgeschlagen:", (err as Error).message);
    }
  }
  return json({ path, commitSha, altText });
}
