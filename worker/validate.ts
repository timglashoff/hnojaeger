// Pruefung von Inhaltsaenderungen - fuer Claudes Vorschlaege und noch einmal
// beim Veroeffentlichen. Das Astro-Schema prueft beim Build sowieso; dieser
// Validator faengt die typischen Fehler aber vorher ab, damit die Praxis eine
// verstaendliche Meldung bekommt statt eines still fehlgeschlagenen Builds.
// Rein und synchron: Alle Dateiinhalte reicht der Aufrufer herein.

import { CONTENT_PREFIX, UPLOAD_PREFIX, resolveRelative } from "./helpers.ts";

export const MAX_FILE_BYTES = 512 * 1024;
export const MAX_CHANGES = 50;
const MAX_ERRORS = 12;

export interface ChangeInput {
  path: string;
  after: string | null;
}

// ---------------------------------------------------------------------------
// Pfade

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function hasSafeSegments(path: string): boolean {
  if (path.length > 300 || path.includes("\\")) return false;
  return path.split("/").every((seg) => SEGMENT.test(seg) && seg !== "." && seg !== "..");
}

/**
 * Bearbeitbare Inhaltsdatei: unter src/content/, Endung .json oder .md.
 * README.md ist Doku fuer Menschen (und Kontext fuer Claude), kein Inhalt.
 */
export function isContentPath(path: string): boolean {
  return (
    typeof path === "string" &&
    path.startsWith(CONTENT_PREFIX) &&
    /\.(json|md)$/.test(path) &&
    !/(^|\/)readme\.md$/i.test(path) &&
    path.length > CONTENT_PREFIX.length + 5 &&
    hasSafeSegments(path)
  );
}

/** Hochgeladenes Bild unter src/assets/images/uploads/ (ohne Unterordner). */
export function isUploadPath(path: string): boolean {
  return (
    typeof path === "string" &&
    path.startsWith(UPLOAD_PREFIX) &&
    !path.slice(UPLOAD_PREFIX.length).includes("/") &&
    /\.(jpg|jpeg|png|webp)$/.test(path) &&
    hasSafeSegments(path)
  );
}

/** Fehlermeldung, wenn der Pfad nicht ueber das Admin geaendert werden darf. */
export function checkContentPath(path: unknown): string | null {
  if (typeof path !== "string" || !path) return "Ein Dateipfad fehlt.";
  if (isUploadPath(path)) {
    return `„${path}“: Bilder werden über den Bild-Upload gespeichert, nicht über Veröffentlichen.`;
  }
  if (!isContentPath(path)) {
    return `„${path}“ darf über das Admin nicht geändert werden (nur .json- und .md-Dateien unter src/content/).`;
  }
  return null;
}

/** Eine gleichartige Datei im selben Ordner - Vorlage fuer neue Dateien. */
export function siblingTemplatePath(path: string, allPaths: Iterable<string>): string | null {
  const dir = path.slice(0, path.lastIndexOf("/") + 1);
  const ext = path.slice(path.lastIndexOf("."));
  const candidates: string[] = [];
  for (const p of allPaths) {
    if (p !== path && p.startsWith(dir) && !p.slice(dir.length).includes("/") && p.endsWith(ext)) {
      candidates.push(p);
    }
  }
  candidates.sort();
  return candidates[0] ?? null;
}

// ---------------------------------------------------------------------------
// JSON-Struktur

type JsonType = "null" | "boolean" | "number" | "string" | "array" | "object";

const TYPE_DE: Record<JsonType, string> = {
  null: "leer (null)",
  boolean: "Ja/Nein-Wert",
  number: "Zahl",
  string: "Text",
  array: "Liste",
  object: "Gruppe von Feldern",
};

function typeOf(v: unknown): JsonType {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  const t = typeof v;
  if (t === "boolean" || t === "number" || t === "string") return t;
  return "object";
}

function where(loc: string): string {
  return loc ? `„${loc}“` : "Die Datei";
}

/** Kompakte Strukturbeschreibung, um gleich gebaute Listeneintraege nur einmal zu pruefen. */
function shapeKey(v: unknown): string {
  const t = typeOf(v);
  if (t === "object") {
    const obj = v as Record<string, unknown>;
    return `{${Object.keys(obj).sort().map((k) => `${k}:${shapeKey(obj[k])}`).join(",")}}`;
  }
  if (t === "array") {
    return `[${[...new Set((v as unknown[]).map(shapeKey))].sort().join("|")}]`;
  }
  return t;
}

function compareInto(oldV: unknown, newV: unknown, loc: string, errors: string[]): void {
  if (errors.length >= MAX_ERRORS) return;
  const to = typeOf(oldV);
  const tn = typeOf(newV);
  if (to !== tn) {
    errors.push(`${where(loc)}: Art des Werts geändert (vorher ${TYPE_DE[to]}, jetzt ${TYPE_DE[tn]}).`);
    return;
  }
  if (to === "object") {
    const o = oldV as Record<string, unknown>;
    const n = newV as Record<string, unknown>;
    const prefix = loc ? `${loc}.` : "";
    for (const key of Object.keys(o)) {
      if (!(key in n)) errors.push(`${where(prefix + key)}: Feld fehlt.`);
    }
    for (const key of Object.keys(n)) {
      if (!(key in o)) errors.push(`${where(prefix + key)}: Feld ist neu und nicht erlaubt.`);
    }
    for (const key of Object.keys(o)) {
      if (key in n) compareInto(o[key], n[key], prefix + key, errors);
    }
    return;
  }
  if (to === "array") {
    const oldItems = oldV as unknown[];
    const newItems = newV as unknown[];
    // Leere Liste: Es gibt kein Vorbild, gegen das wir pruefen koennten -
    // hier verlassen wir uns auf das Astro-Schema beim Build.
    if (oldItems.length === 0) return;
    // Je Bauart ein Vorbild; Eintraege duerfen einer beliebigen vorhandenen Bauart folgen.
    const templates = new Map<string, unknown>();
    for (const item of oldItems) {
      const key = shapeKey(item);
      if (!templates.has(key)) templates.set(key, item);
    }
    newItems.forEach((item, i) => {
      let best: string[] | null = null;
      for (const template of templates.values()) {
        const e: string[] = [];
        compareInto(template, item, `${loc}[${i + 1}]`, e);
        if (e.length === 0) return;
        if (!best || e.length < best.length) best = e;
      }
      if (best) errors.push(...best);
    });
  }
}

/** Vergleicht zwei JSON-Werte: gleiche Felder je Ebene, gleiche Wertarten. */
export function compareJsonStructure(oldValue: unknown, newValue: unknown): string[] {
  const errors: string[] = [];
  compareInto(oldValue, newValue, "", errors);
  return errors.slice(0, MAX_ERRORS);
}

const IMAGE_REF = /^\.{1,2}\/[^\s]*\.(jpe?g|png|webp|avif|gif|svg)$/i;

function collectImageRefs(v: unknown, out: Set<string>): void {
  if (typeof v === "string") {
    if (IMAGE_REF.test(v)) out.add(v);
  } else if (Array.isArray(v)) {
    for (const item of v) collectImageRefs(item, out);
  } else if (v && typeof v === "object") {
    for (const item of Object.values(v)) collectImageRefs(item, out);
  }
}

// ---------------------------------------------------------------------------
// Markdown-Frontmatter

/** Schluessel der obersten Ebene im Frontmatter, oder null ohne Frontmatter. */
export function frontmatterKeys(markdown: string): string[] | null {
  const match = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown);
  if (!match) {
    // Leeres Frontmatter ("---\n---") separat, weil die Regex oben eine Zeile dazwischen erwartet.
    return /^﻿?---\r?\n---[ \t]*(?:\r?\n|$)/.test(markdown) ? [] : null;
  }
  const keys = new Set<string>();
  for (const line of match[1]!.split(/\r?\n/)) {
    const m = /^([A-Za-z0-9_][A-Za-z0-9_-]*)[ \t]*:/.exec(line);
    if (m) keys.add(m[1]!);
  }
  return [...keys];
}

function compareFrontmatter(before: string, after: string): string[] {
  const oldKeys = frontmatterKeys(before);
  const newKeys = frontmatterKeys(after);
  if (oldKeys === null) {
    return newKeys === null ? [] : ["Die Datei hatte keinen Kopfbereich (Frontmatter) – bitte keinen hinzufügen."];
  }
  if (newKeys === null) {
    return ["Der Kopfbereich (Frontmatter zwischen den ---‑Zeilen) fehlt oder ist beschädigt."];
  }
  const errors: string[] = [];
  for (const k of oldKeys) if (!newKeys.includes(k)) errors.push(`Kopfbereich: Feld „${k}“ fehlt.`);
  for (const k of newKeys) if (!oldKeys.includes(k)) errors.push(`Kopfbereich: Feld „${k}“ ist neu und nicht erlaubt.`);
  return errors;
}

// ---------------------------------------------------------------------------
// Einzelne Aenderung

export interface ValidateOptions {
  /** Aktueller Inhalt auf main (null = Datei existiert noch nicht). */
  before: string | null;
  /** Inhalt einer gleichartigen Datei im selben Ordner, fuer neue Dateien. */
  template?: string | null;
  /** Alle Pfade im Repo (fuer Bildverweise und Loeschregeln). */
  existingPaths?: ReadonlySet<string>;
}

/** Liefert deutsche Fehlermeldungen; leere Liste = in Ordnung. */
export function validateChange(path: string, after: string | null, opts: ValidateOptions): string[] {
  const pathError = checkContentPath(path);
  if (pathError) return [pathError];
  const label = `„${path.slice(CONTENT_PREFIX.length)}“`;
  const { before, template, existingPaths } = opts;

  if (after === null) {
    if (before === null) return [`${label}: Datei existiert nicht und kann nicht gelöscht werden.`];
    // Loeschen nur in Sammlungen (z. B. eine Leistung), nie Einzeldateien wie
    // site.json - deren Fehlen wuerde den Build sofort brechen.
    const rel = path.slice(CONTENT_PREFIX.length);
    const inCollection = rel.includes("/");
    const hasSibling = existingPaths ? siblingTemplatePath(path, existingPaths) !== null : false;
    if (!inCollection || !hasSibling) {
      return [`${label}: Diese Datei kann nicht gelöscht werden.`];
    }
    return [];
  }

  if (typeof after !== "string") return [`${label}: Inhalt fehlt.`];
  if (new TextEncoder().encode(after).length > MAX_FILE_BYTES) {
    return [`${label}: Datei ist zu groß.`];
  }
  if (!after.trim()) return [`${label}: Datei darf nicht leer sein.`];

  const reference = before ?? template ?? null;
  if (reference === null) {
    return [`${label}: Neue Dateien sind nur in Ordnern mit gleichartigen Dateien möglich.`];
  }

  if (path.endsWith(".md")) {
    return compareFrontmatter(reference, after).map((e) => `${label}: ${e}`);
  }

  let newValue: unknown;
  try {
    newValue = JSON.parse(after);
  } catch (err) {
    return [`${label}: Kein gültiges JSON (${(err as Error).message}).`];
  }
  let oldValue: unknown;
  try {
    oldValue = JSON.parse(reference);
  } catch {
    // Die aktuelle Datei selbst ist kaputt - dann nur pruefen, ob die neue gueltig ist.
    return [];
  }
  const errors = compareJsonStructure(oldValue, newValue).map((e) => `${label}: ${e}`);

  // Bildverweise muessen auf vorhandene Dateien zeigen, sonst bricht Astros
  // image() den Build ab. Bereits vorhandene Verweise pruefen wir nicht erneut.
  if (existingPaths && errors.length === 0) {
    const oldRefs = new Set<string>();
    if (before !== null) collectImageRefs(oldValue, oldRefs);
    const newRefs = new Set<string>();
    collectImageRefs(newValue, newRefs);
    for (const ref of newRefs) {
      if (oldRefs.has(ref)) continue;
      const resolved = resolveRelative(path, ref);
      if (!resolved || !existingPaths.has(resolved)) {
        errors.push(`${label}: Bild „${ref}“ gibt es nicht.`);
      }
    }
  }
  return errors;
}

/** Pruefungen ueber alle Aenderungen hinweg (Anzahl, doppelte Pfade, Form). */
export function validateChangeSet(changes: unknown): string[] {
  if (!Array.isArray(changes) || changes.length === 0) return ["Keine Änderungen übergeben."];
  if (changes.length > MAX_CHANGES) return [`Zu viele Änderungen auf einmal (höchstens ${MAX_CHANGES}).`];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const c of changes as unknown[]) {
    const change = c as Partial<ChangeInput> | null;
    if (!change || typeof change !== "object") {
      errors.push("Ungültiger Eintrag in den Änderungen.");
      continue;
    }
    const pathError = checkContentPath(change.path);
    if (pathError) {
      errors.push(pathError);
      continue;
    }
    if (change.after !== null && typeof change.after !== "string") {
      errors.push(`„${change.path}“: Inhalt muss Text oder null sein.`);
    }
    if (seen.has(change.path!)) errors.push(`„${change.path}“ ist doppelt enthalten.`);
    seen.add(change.path!);
  }
  return errors;
}
