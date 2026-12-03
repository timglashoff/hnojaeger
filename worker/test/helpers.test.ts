// Tests fuer Commit-Nachrichten, Dateinamen und kleine Helfer.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  base64ToUtf8,
  buildCommitMessage,
  bytesToBase64,
  formatBerlinDateTime,
  labelFor,
  parseCommitMessage,
  relativePath,
  resolveRelative,
  slugify,
  sniffImageMime,
  uploadPathFor,
  yearMonthBerlin,
} from "../helpers.ts";

describe("Commit-Nachricht", () => {
  it("haengt den Trailer an", () => {
    assert.equal(
      buildCommitMessage("Praxis vom 23.12. bis 2.1. geschlossen."),
      "Praxis vom 23.12. bis 2.1. geschlossen.\n\nGeändert-über: Website-Admin\n",
    );
  });

  it("uebernimmt einen Body und normalisiert Zeilenenden", () => {
    assert.equal(
      buildCommitMessage("  Neue Sprechzeiten.\r\n\r\nMittwochs bis 18 Uhr.  "),
      "Neue Sprechzeiten.\n\nMittwochs bis 18 Uhr.\n\nGeändert-über: Website-Admin\n",
    );
  });

  it("verdoppelt den Trailer nicht und faengt leere Zusammenfassungen ab", () => {
    const msg = buildCommitMessage("Text\n\nGeändert-über: Website-Admin");
    assert.equal(msg.match(/Geändert-über/g)?.length, 1);
    assert.match(buildCommitMessage("   "), /^Inhalte aktualisiert\n/);
  });

  it("kuerzt sehr lange Betreffzeilen und behaelt den vollen Text im Body", () => {
    const long = "Wort ".repeat(40).trim();
    const msg = buildCommitMessage(long);
    const [subject, , body] = msg.split("\n");
    assert.ok(subject!.length <= 122, subject);
    assert.ok(subject!.endsWith("…"));
    assert.equal(body, long);
  });

  it("parst Zusammenfassung und Body ohne Trailer", () => {
    const parsed = parseCommitMessage(buildCommitMessage("Neue Sprechzeiten.\n\nMittwochs bis 18 Uhr."));
    assert.deepEqual(parsed, { summary: "Neue Sprechzeiten.", body: "Mittwochs bis 18 Uhr." });
  });
});

describe("Dateinamen fuer Uploads", () => {
  it("bereinigt Namen", () => {
    assert.equal(slugify("Wartezimmer Neu (2).JPG"), "wartezimmer-neu-2");
    assert.equal(slugify("Größe_Übersicht.png"), "groesse-uebersicht");
    assert.equal(slugify("Café Crème.webp"), "cafe-creme");
    assert.equal(slugify("../../etc/passwd"), "etc-passwd");
    assert.equal(slugify("???.jpg"), "bild");
    assert.ok(slugify("a".repeat(200)).length <= 60);
  });

  it("baut Pfad mit Monat (deutsche Zeit) und vermeidet Dubletten", () => {
    // 31.12. 23:30 UTC ist in Berlin schon Januar.
    const now = new Date("2026-12-31T23:30:00Z");
    assert.equal(yearMonthBerlin(now), "2027-01");
    const existing = new Set([
      "src/assets/images/uploads/2027-01-team.jpg",
      "src/assets/images/uploads/2027-01-team-2.jpg",
    ]);
    assert.equal(uploadPathFor("Team.jpeg", "image/jpeg", now, existing), "src/assets/images/uploads/2027-01-team-3.jpg");
    assert.equal(uploadPathFor("Team.png", "image/png", now, existing), "src/assets/images/uploads/2027-01-team.png");
    assert.throws(() => uploadPathFor("x.gif", "image/gif", now, existing));
  });

  it("erkennt Bildformate an den ersten Bytes", () => {
    assert.equal(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
    assert.equal(sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
    assert.equal(sniffImageMime(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "image/webp");
    assert.equal(sniffImageMime(new TextEncoder().encode("<svg xmlns=")), null);
    assert.equal(sniffImageMime(new TextEncoder().encode("GIF89a")), null);
  });
});

describe("Kleine Helfer", () => {
  it("leitet deutsche Bezeichnungen aus Pfaden ab", () => {
    assert.equal(labelFor("src/content/leistungen/allergologie.json"), "Leistungen › Allergologie");
    assert.equal(labelFor("src/content/seiten/impressum.md"), "Seiten › Impressum");
    assert.equal(labelFor("src/content/startseite.json"), "Startseite");
    assert.equal(labelFor("src/content/site.json"), "Stammdaten");
    assert.equal(labelFor("src/content/allgemein.json"), "Allgemeine Texte");
    assert.equal(labelFor("src/content/leistungen/aesthetische-medizin.json"), "Leistungen › Ästhetische Medizin");
    assert.equal(labelFor("src/content/leistungen/kinder-hno.json"), "Leistungen › Kinder HNO");
    assert.equal(labelFor("src/content/leistungen/oeffnungs-zeiten.json"), "Leistungen › Öffnungs Zeiten");
    assert.equal(labelFor("src/content/leistungen/neue-dauer.json"), "Leistungen › Neue Dauer");
  });

  it("rechnet relative Bildpfade hin und zurueck", () => {
    const img = "src/assets/images/uploads/2026-12-a.jpg";
    assert.equal(relativePath("src/content/leistungen/x.json", img), "../../assets/images/uploads/2026-12-a.jpg");
    assert.equal(relativePath("src/content/site.json", img), "../assets/images/uploads/2026-12-a.jpg");
    assert.equal(relativePath("src/content/x.json", "src/content/bilder/a.jpg"), "./bilder/a.jpg");
    assert.equal(resolveRelative("src/content/leistungen/x.json", "../../assets/images/uploads/2026-12-a.jpg"), img);
    assert.equal(resolveRelative("a.json", "../../x.jpg"), null);
  });

  it("dekodiert base64 mit Umlauten und Zeilenumbruechen (wie GitHub)", () => {
    const text = "Schließung über Weihnachten: „Praxis geschlossen“ – äöü ÄÖÜ ß €";
    const b64 = bytesToBase64(new TextEncoder().encode(text));
    const wrapped = b64.replace(/(.{20})/g, "$1\n");
    assert.equal(base64ToUtf8(wrapped), text);
  });

  it("kodiert grosse Binaerdaten in Bloecken", () => {
    const bytes = new Uint8Array(200_000).map((_, i) => i % 256);
    assert.equal(bytesToBase64(bytes), Buffer.from(bytes).toString("base64"));
  });

  it("formatiert Datum und Uhrzeit in deutscher Zeit", () => {
    assert.equal(formatBerlinDateTime(new Date("2026-12-01T13:12:00Z")), "01.12.2026, 14:12");
    assert.equal(formatBerlinDateTime(new Date("2026-07-01T13:12:00Z")), "01.07.2026, 15:12");
  });
});
