// Reine Hilfsfunktionen ohne Cloudflare- oder Netzwerkbezug.
// Bewusst getrennt, damit "node --test" sie ohne Worker-Laufzeit pruefen kann.

export const CONTENT_PREFIX = "src/content/";
export const UPLOAD_PREFIX = "src/assets/images/uploads/";
export const COMMIT_TRAILER = "Geändert-über: Website-Admin";
export const COMMIT_AUTHOR_NAME = "Website-Admin";

export type FileKind = "json" | "markdown";

export function kindOf(path: string): FileKind {
  return path.endsWith(".md") ? "markdown" : "json";
}

// Bezeichnungen fuer bekannte Ordner/Dateien. Alles andere wird aus dem
// Dateinamen abgeleitet, damit neue Inhaltsdateien ohne Codeaenderung
// im Admin auftauchen.
const LABEL_WORDS: Record<string, string> = {
  site: "Stammdaten",
  allgemein: "Allgemeine Texte",
  startseite: "Startseite",
  leistungen: "Leistungen",
  seiten: "Seiten",
  praxis: "Praxis",
  team: "Team",
  aktuelles: "Aktuelles",
  impressum: "Impressum",
  datenschutz: "Datenschutz",
  kontakt: "Kontakt",
  sprechzeiten: "Sprechzeiten",
  "ueber-uns": "Über uns",
  "ueber-mich": "Über mich",
};

// Abkuerzungen, die in Dateinamen klein geschrieben stehen.
const ABBREVIATIONS: Record<string, string> = { hno: "HNO", faq: "FAQ", igel: "IGeL" };

function humanizeWord(word: string): string {
  const lower = word.toLowerCase();
  if (ABBREVIATIONS[lower]) return ABBREVIATIONS[lower];
  // Dateinamen schreiben Umlaute aus. Am Wortanfang vor einem Konsonanten ist
  // "ae/oe/ue" im Deutschen praktisch immer ein Umlaut ("aesthetische").
  const umlaut = /^(ae|oe|ue)(?=[bcdfghjklmnpqrstvwxyz])/.exec(lower);
  const w = umlaut ? { ae: "ä", oe: "ö", ue: "ü" }[umlaut[1] as "ae" | "oe" | "ue"] + lower.slice(2) : lower;
  return w.charAt(0).toUpperCase() + w.slice(1);
}

function humanize(segment: string): string {
  const known = LABEL_WORDS[segment.toLowerCase()];
  if (known) return known;
  return segment.split(/[-_]+/).filter(Boolean).map(humanizeWord).join(" ");
}

/** "src/content/leistungen/allergologie.json" -> "Leistungen › Allergologie" */
export function labelFor(path: string): string {
  const rel = path.startsWith(CONTENT_PREFIX) ? path.slice(CONTENT_PREFIX.length) : path;
  const parts = rel.split("/");
  const last = parts.pop() ?? "";
  parts.push(last.replace(/\.(json|md)$/i, ""));
  return parts.map(humanize).join(" › ");
}

// ---------------------------------------------------------------------------
// Commit-Nachrichten

/**
 * Baut die Commit-Nachricht: erste Zeile = Zusammenfassung, optionaler Text,
 * am Ende der Trailer, an dem die Historie Admin-Commits erkennt.
 */
export function buildCommitMessage(summary: string): string {
  const normalized = summary.replace(/\r\n?/g, "\n").trim();
  const [firstLine = "", ...rest] = normalized.split("\n");
  let subject = firstLine.replace(/\s+/g, " ").trim();
  if (!subject) subject = "Inhalte aktualisiert";
  // Sehr lange Betreffzeilen werden in GitHub abgeschnitten; der volle Text
  // landet dann im Body, damit nichts verloren geht.
  let body = rest.join("\n").trim();
  if (subject.length > 120) {
    const cut = subject.lastIndexOf(" ", 117);
    const short = subject.slice(0, cut > 60 ? cut : 117).trimEnd() + " …";
    body = body ? `${subject}\n\n${body}` : subject;
    subject = short;
  }
  // Ein vom Client mitgeschickter Trailer soll nicht doppelt erscheinen.
  body = body
    .split("\n")
    .filter((line) => !line.startsWith("Geändert-über:"))
    .join("\n")
    .trim();
  return body
    ? `${subject}\n\n${body}\n\n${COMMIT_TRAILER}\n`
    : `${subject}\n\n${COMMIT_TRAILER}\n`;
}

/** Zerlegt eine Commit-Nachricht in Zusammenfassung und Text (ohne Trailer). */
export function parseCommitMessage(message: string): { summary: string; body: string } {
  const lines = message.replace(/\r\n?/g, "\n").split("\n");
  const summary = (lines.shift() ?? "").trim();
  const body = lines
    .filter((line) => !/^(Geändert-über|Co-Authored-By|Signed-off-by):/i.test(line))
    .join("\n")
    .trim();
  return { summary, body };
}

// ---------------------------------------------------------------------------
// Dateinamen fuer Uploads

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function extensionForMime(mime: string): string | null {
  return MIME_EXT[mime] ?? null;
}

/** Erkennt das Bildformat an den ersten Bytes - dem Content-Type des Browsers trauen wir nicht. */
export function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

/** "Wartezimmer Neu (2).JPG" -> "wartezimmer-neu-2" */
export function slugify(name: string): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, "");
  const slug = base
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "bild";
}

/** Jahr-Monat in deutscher Zeit, damit ein Upload um 0:30 Uhr nicht im Vormonat landet. */
export function yearMonthBerlin(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "0000";
  const m = parts.find((p) => p.type === "month")?.value ?? "00";
  return `${y}-${m}`;
}

/**
 * Zielpfad fuer ein hochgeladenes Bild. Existiert der Name schon, wird
 * "-2", "-3" ... angehaengt, statt ein vorhandenes Bild zu ueberschreiben.
 */
export function uploadPathFor(
  originalName: string,
  mime: string,
  now: Date,
  existingPaths: ReadonlySet<string>,
): string {
  const ext = extensionForMime(mime);
  if (!ext) throw new Error(`Nicht unterstuetzter Bildtyp: ${mime}`);
  const stem = `${yearMonthBerlin(now)}-${slugify(originalName)}`;
  let candidate = `${UPLOAD_PREFIX}${stem}.${ext}`;
  for (let i = 2; existingPaths.has(candidate); i++) {
    candidate = `${UPLOAD_PREFIX}${stem}-${i}.${ext}`;
  }
  return candidate;
}

// ---------------------------------------------------------------------------
// Datum & Pfade

/** "01.12.2026, 14:12" in deutscher Zeit */
export function formatBerlinDateTime(date: Date): string {
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** "Donnerstag, 3. Dezember 2026" in deutscher Zeit */
export function formatBerlinLongDate(date: Date): string {
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

/** Relativer Pfad von der Datei `fromFile` zu `toPath` (beides Repo-Pfade). */
export function relativePath(fromFile: string, toPath: string): string {
  const from = fromFile.split("/").slice(0, -1);
  const to = toPath.split("/");
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  const up = from.length - i;
  const rest = to.slice(i).join("/");
  return up === 0 ? `./${rest}` : `${"../".repeat(up)}${rest}`;
}

/** Loest einen relativen Pfad aus Sicht von `fromFile` zu einem Repo-Pfad auf. */
export function resolveRelative(fromFile: string, rel: string): string | null {
  const stack = fromFile.split("/").slice(0, -1);
  for (const part of rel.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join("/");
}

// ---------------------------------------------------------------------------
// Base64 <-> Bytes/UTF-8 (GitHub liefert Inhalte base64-kodiert, mit Umbruechen)

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function base64ToUtf8(b64: string): string {
  return new TextDecoder("utf-8").decode(base64ToBytes(b64));
}

export function bytesToBase64(bytes: Uint8Array): string {
  // In Bloecken, weil String.fromCharCode(...grossesArray) den Stack sprengt.
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
