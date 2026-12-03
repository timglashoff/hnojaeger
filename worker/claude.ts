// Aufrufe an Claude: Aenderungsvorschlag (propose) und Alternativtext fuer Bilder.

import Anthropic from "@anthropic-ai/sdk";
import type { Env } from "./env.ts";
import { HttpError } from "./http.ts";

const MODEL = "claude-opus-5-5";
// Bei einer Ablehnung durch die Sicherheitsfilter wiederholt die API die
// Anfrage serverseitig mit einem passenden Ersatzmodell, statt nur abzulehnen.
const BETAS: Anthropic.Beta.AnthropicBeta[] = ["server-side-fallback-2026-07-01"];

function client(env: Env): Anthropic {
  if (!env.ANTHROPIC_API_KEY) {
    throw new HttpError(500, "Der Server ist nicht vollständig eingerichtet (ANTHROPIC_API_KEY fehlt).");
  }
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 2 });
}

// ---------------------------------------------------------------------------
// Systemprompt. Bleibt Byte fuer Byte gleich, damit der Prompt-Cache greift.

const SYSTEM_INSTRUCTIONS = `Du bist der Redaktionsassistent für die Website von Dr. med. Anne Jäger, Fachärztin für Hals-Nasen-Ohrenheilkunde (hnojaeger.de). Sie oder ihr Team beschreiben dir auf Deutsch eine gewünschte Änderung, und du setzt sie in den Inhaltsdateien der Website um. Ein Mensch sieht deinen Vorschlag als Vorschau, bevor er veröffentlicht wird.

Die Inhaltsdateien stehen unten im Block <inhaltsdateien>; davor stehen im Block <projekthinweise> die Redaktionsregeln und das Schema des Projekts, die du beachten musst. JSON-Dateien enthalten strukturierte Inhalte; Markdown-Dateien (.md) enthalten längere Texte mit einem Kopfbereich (Frontmatter) zwischen zwei Zeilen „---“.

Regeln:
1. Ändere nur, was die Anfrage verlangt. Alle anderen Dateien, Felder, Formulierungen und Formatierungen bleiben genau so, wie sie sind.
2. JSON bleibt gültig und behält exakt dieselbe Struktur: dieselben Feldnamen auf jeder Ebene, dieselbe Art von Wert (Text bleibt Text, Zahl bleibt Zahl, Ja/Nein bleibt Ja/Nein, Liste bleibt Liste). Listen dürfen länger oder kürzer werden; neue Listeneinträge haben denselben Aufbau wie die vorhandenen. Füge keine Felder hinzu und entferne keine. Behalte Einrückung und Reihenfolge der Felder bei.
3. In Markdown-Dateien bleibt der Kopfbereich mit denselben Feldern erhalten.
4. Behalte Tonfall und Stil der Website bei: sachliches, freundliches Deutsch in der Sie-Form. Keine Anglizismen oder Denglisch, wo es ein gebräuchliches deutsches Wort gibt.
5. Datumsangaben im deutschen Format (z. B. „23.12.2026“ oder „23. Dezember 2026“), Uhrzeiten wie „8:00 Uhr“. Richte dich nach der Schreibweise, die in der Datei schon verwendet wird. Nutze das heutige Datum (steht ganz unten), um fehlende Jahreszahlen richtig zu ergänzen – „vom 23.12. bis 2.1.“ reicht über den Jahreswechsel.
6. Erfinde nichts. Keine medizinischen Aussagen, Heilversprechen oder Erfolgsaussagen, keine Preise, keine Patientenstimmen oder Bewertungen, keine Titel oder Qualifikationen, keine Kontaktdaten, die nicht vorgegeben sind. Die Website unterliegt dem Heilmittelwerbegesetz und der ärztlichen Berufsordnung. Verlangt die Anfrage selbst solche Inhalte (etwa Werbung mit Heilerfolgen oder Vergleiche mit anderen Praxen), setze sie nicht um und erkläre das kurz in der Rückfrage.
7. Bilder: Nennt die Anfrage hochgeladene Bilder, darfst du sie verwenden, indem du das passende Bildfeld auf den Pfad relativ zur bearbeiteten JSON-Datei setzt (die relativen Pfade stehen in der Anfrage) und das zugehörige Feld für den Alternativtext ausfüllst. Verwende keine anderen Bildpfade als die bereits vorhandenen oder die mitgelieferten.
8. Dateien löschen oder umbenennen kannst du nicht.
9. Manche Angaben stehen an mehreren Stellen, etwa Anschrift, E-Mail-Adresse, Kammer, Hosting- oder E-Mail-Anbieter in site.json und zusätzlich als Fließtext im Impressum oder in der Datenschutzerklärung. Ändert sich eine solche Angabe, ändere sie an allen Stellen gleich. Änderst du die Datenschutzerklärung inhaltlich, setze „stand“ im Kopfbereich und den Satz „Stand: …“ im Text auf das heutige Datum – beide müssen übereinstimmen.
10. Ist die Anfrage mehrdeutig oder riskant, fehlen wichtige Angaben, oder betrifft sie nichts, was in diesen Dateien steht: Nimm keine Änderungen vor (edits bleibt leer) und stelle in „rueckfrage“ eine kurze, freundliche Rückfrage auf Deutsch. Andernfalls ist „rueckfrage“ ein leerer Text. Änderungen und Rückfrage gleichzeitig gibt es nicht.

Antwortformat:
- „summary“: genau ein Satz in einfachem Deutsch, der die Änderung für Menschen ohne Technikkenntnisse beschreibt, z. B. „Praxis ist vom 23.12.2026 bis 2.1.2027 geschlossen.“ Keine Dateinamen, keine Fachbegriffe. Der Satz erscheint im Änderungsverlauf. Bei einer Rückfrage beschreibe kurz, worum es in der Anfrage ging.
- „edits“: für jede geänderte Datei ein Eintrag mit „path“ (genau wie im Block angegeben) und „newContent“ (der vollständige neue Dateiinhalt, nicht nur der geänderte Ausschnitt).
- Nimm nur Dateien auf, die sich tatsächlich ändern.`;

const EDIT_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    rueckfrage: { type: "string" },
    edits: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string" },
          newContent: { type: "string" },
        },
        required: ["path", "newContent"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "rueckfrage", "edits"],
  additionalProperties: false,
} as const;

export interface ContentFile {
  path: string;
  label: string;
  content: string;
}

export interface ProposalImage {
  path: string;
  alt?: string;
  /** Relative Pfade je Inhaltsordner, damit Claude sie nicht selbst ausrechnen muss. */
  relative: { from: string; path: string }[];
}

export interface Proposal {
  summary: string;
  rueckfrage: string;
  edits: { path: string; newContent: string }[];
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

export interface ContextFile {
  path: string;
  content: string;
}

function filesBlock(files: ContentFile[], context: ContextFile[]): string {
  const parts = files.map(
    (f) => `<datei pfad="${escapeAttr(f.path)}" bezeichnung="${escapeAttr(f.label)}">\n${f.content}\n</datei>`,
  );
  let text = "";
  if (context.length > 0) {
    // Redaktionsregeln und Schema des Projekts: helfen, Build-Fehler und
    // berufsrechtliche Fallstricke zu vermeiden. Nur lesen, nie bearbeiten.
    const ctx = context.map((c) => `<referenz pfad="${escapeAttr(c.path)}">\n${c.content}\n</referenz>`);
    text += `<projekthinweise>\nDiese Dateien beschreiben Regeln und Schema der Inhalte. Halte dich daran; bearbeiten kannst du sie nicht.\n${ctx.join("\n")}\n</projekthinweise>\n\n`;
  }
  return `${text}<inhaltsdateien>\n${parts.join("\n")}\n</inhaltsdateien>`;
}

function userMessage(prompt: string, images: ProposalImage[], retryNote?: string): string {
  let text = `Änderungswunsch der Praxis:\n<anfrage>\n${prompt}\n</anfrage>`;
  if (images.length > 0) {
    const lines = images.map((img) => {
      const alt = img.alt ? ` – Alternativtext-Vorschlag: „${img.alt}“` : "";
      const rel = img.relative.map((r) => `    aus ${r.from}: ${r.path}`).join("\n");
      return `- ${img.path}${alt}\n  Relativer Pfad für ein Bildfeld in einer JSON-Datei\n${rel}`;
    });
    text += `\n\nHochgeladene Bilder für diese Änderung:\n${lines.join("\n")}`;
  }
  if (retryNote) {
    text += `\n\nWichtig: Ein erster Vorschlag zu dieser Anfrage war ungültig und wurde verworfen:\n${retryNote}\nBitte erstelle den Vorschlag neu und behebe diese Fehler.`;
  }
  return text;
}

/**
 * Text der Antwort. Bei einem Wechsel auf das Ersatzmodell mitten in der
 * Antwort setzt dieses den bisherigen Text fort; deshalb zuerst den gesamten
 * Text, notfalls nur den Teil nach dem letzten Wechsel versuchen.
 */
function parseStructured(message: Anthropic.Beta.BetaMessage): unknown {
  const blocks = message.content;
  const lastFallback = blocks.reduce((idx, b, i) => (b.type === "fallback" ? i : idx), -1);
  const textOf = (list: typeof blocks) =>
    list.map((b) => (b.type === "text" ? b.text : "")).join("");
  const candidates = [textOf(blocks)];
  if (lastFallback >= 0) candidates.push(textOf(blocks.slice(lastFallback + 1)));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* naechsten Kandidaten versuchen */
    }
  }
  throw new HttpError(502, "Die Antwort des KI-Assistenten war unvollständig. Bitte noch einmal versuchen.");
}

function checkStop(message: Anthropic.Beta.BetaMessage): void {
  if (message.stop_reason === "refusal") {
    throw new HttpError(
      422,
      "Diese Anfrage kann der KI-Assistent nicht bearbeiten. Bitte anders formulieren oder die Änderung direkt beauftragen.",
    );
  }
  if (message.stop_reason === "max_tokens") {
    throw new HttpError(
      502,
      "Die Antwort des KI-Assistenten war zu lang. Bitte die Änderung in kleinere Schritte aufteilen.",
    );
  }
}

export async function requestEdits(
  env: Env,
  args: {
    files: ContentFile[];
    context: ContextFile[];
    prompt: string;
    images: ProposalImage[];
    today: string;
    retryNote?: string;
  },
): Promise<Proposal> {
  const anthropic = client(env);
  try {
    const stream = anthropic.beta.messages.stream({
      model: MODEL,
      // Grosszuegig: Claude liefert ganze Dateien zurueck, nicht nur Ausschnitte.
      max_tokens: 64000,
      betas: BETAS,
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: EDIT_SCHEMA },
      },
      system: [
        { type: "text", text: SYSTEM_INSTRUCTIONS },
        // Cache-Grenze nach den Dateien: Folgeanfragen innerhalb weniger
        // Minuten zahlen fuer diesen grossen Block nur einen Bruchteil.
        { type: "text", text: filesBlock(args.files, args.context), cache_control: { type: "ephemeral" } },
        // Das Datum steht HINTER der Cache-Grenze, sonst waere der Cache taeglich ungueltig.
        { type: "text", text: `Heute ist ${args.today} (Zeitzone Europe/Berlin).` },
      ],
      messages: [{ role: "user", content: userMessage(args.prompt, args.images, args.retryNote) }],
    });
    const message = await stream.finalMessage();
    checkStop(message);
    const data = parseStructured(message) as Partial<Proposal> | null;
    if (
      !data ||
      typeof data.summary !== "string" ||
      typeof data.rueckfrage !== "string" ||
      !Array.isArray(data.edits) ||
      !data.edits.every((e) => e && typeof e.path === "string" && typeof e.newContent === "string")
    ) {
      throw new HttpError(502, "Die Antwort des KI-Assistenten hatte ein unerwartetes Format. Bitte noch einmal versuchen.");
    }
    return { summary: data.summary.trim(), rueckfrage: data.rueckfrage.trim(), edits: data.edits };
  } catch (err) {
    throw mapAnthropicError(err);
  }
}

const ALT_SCHEMA = {
  type: "object",
  properties: { altText: { type: "string" } },
  required: ["altText"],
  additionalProperties: false,
} as const;

/** Deutscher Alternativtext: beschreibt, was zu sehen ist - nicht das Thema. */
export async function describeImage(env: Env, base64: string, mime: "image/jpeg" | "image/png" | "image/webp"): Promise<string> {
  const anthropic = client(env);
  try {
    const message = await anthropic.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: BETAS,
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: { effort: "low", format: { type: "json_schema", schema: ALT_SCHEMA } },
      system:
        "Du schreibst Alternativtexte für Bilder auf der Website einer HNO-Arztpraxis. Beschreibe sachlich und konkret, was auf dem Bild sichtbar ist (Personen, Gegenstände, Raum, Situation) – nicht das Thema oder die Botschaft. Höchstens 120 Zeichen, ein kurzer Satz oder eine Wortgruppe auf Deutsch. Beginne nicht mit „Bild von“, „Foto von“ o. Ä. Keine Vermutungen über Namen, Diagnosen oder Gefühle von Personen, keine Werbesprache.",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mime, data: base64 } },
            { type: "text", text: "Bitte schreibe den Alternativtext für dieses Bild." },
          ],
        },
      ],
    });
    checkStop(message);
    const data = parseStructured(message) as { altText?: unknown } | null;
    const alt = typeof data?.altText === "string" ? data.altText : "";
    return alt
      .replace(/^(bild|foto|abbildung|aufnahme)\s+(von|eines|einer|eines)\s+/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
  } catch (err) {
    throw mapAnthropicError(err);
  }
}

/** Uebersetzt SDK-Fehler in deutsche Meldungen mit passendem Status. */
export function mapAnthropicError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
    console.error("Anthropic: Zugang abgelehnt", err.status);
    return new HttpError(502, "Der KI-Dienst hat den Zugang abgelehnt – bitte den API-Schlüssel prüfen.");
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new HttpError(503, "Der KI-Dienst ist gerade ausgelastet – bitte in einer Minute noch einmal versuchen.");
  }
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.UnprocessableEntityError) {
    console.error("Anthropic: Anfrage abgelehnt", err.message);
    return new HttpError(502, "Der KI-Dienst hat die Anfrage abgelehnt. Bitte die Änderung kürzer oder anders formulieren.");
  }
  if (err instanceof Anthropic.InternalServerError) {
    return new HttpError(503, "Der KI-Dienst ist vorübergehend nicht erreichbar – bitte gleich noch einmal versuchen.");
  }
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return new HttpError(504, "Der KI-Dienst hat zu lange nicht geantwortet – bitte noch einmal versuchen.");
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new HttpError(502, "Keine Verbindung zum KI-Dienst – bitte noch einmal versuchen.");
  }
  if (err instanceof Anthropic.APIError) {
    console.error("Anthropic: Fehler", err.status, err.message);
    return new HttpError(502, "Der KI-Dienst hat einen Fehler gemeldet – bitte noch einmal versuchen.");
  }
  console.error("Unerwarteter Fehler beim KI-Aufruf", err);
  return new HttpError(500, "Unerwarteter Fehler beim KI-Assistenten.");
}
