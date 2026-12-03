# Inhalte

Sämtliche redigierbaren Texte und Stammdaten der Website. Der Code unter
`src/pages`, `src/components` und `src/layouts` liest nur von hier (über
`src/lib/inhalte.ts`); wer Inhalte ändert, ändert ausschließlich diese Dateien.
Die Schemas stehen in `src/content.config.ts` — ein fehlendes oder falsch
geschriebenes Pflichtfeld lässt den Build mit einer Meldung abbrechen.

| Datei | Inhalt |
| --- | --- |
| `site.json` | Stammdaten: Name, Rolle, Kontakt, Tätigkeitsorte, Kammer, Doctolib, Angaben für Impressum/Datenschutz, Texte der strukturierten Daten |
| `startseite.json` | Startseite: Titel/Description, Hero, Statement, Schwerpunkte (mit Bildern), Leistungsspektrum, Vita, Sprechstunden-Hinweis |
| `leistungen/<slug>.json` | je eine Fachseite unter `/leistungen/<slug>/` inkl. FAQ; der Dateiname ist der Slug |
| `seiten/impressum.md` | Impressum (Markdown) |
| `seiten/datenschutz.md` | Datenschutzerklärung (Markdown) |
| `seiten/gesundheitsinformationen.md` | Medizinischer Haftungsausschluss (Markdown) |
| `allgemein.json` | Navigation, Footer, Haftungsausschluss der Fachseiten, Leistungsübersicht, 404-Seite |

## Format

- JSON: 2 Leerzeichen Einzug, UTF-8, Zeilenumbruch am Dateiende. Keine
  berechneten Werte — Sortierung, zusammengesetzte Seitentitel („… – Dr. Anne
  Jäger"), Jahreszahl im Footer usw. erledigt der Code.
- Geschützte Leerzeichen stehen als ` ` (z. B. „Hörtest / Audiometrie"),
  damit Schrägstrich-Paare nicht umbrechen.
- Bilder: Pfad **relativ zur Inhaltsdatei**, z. B.
  `"../assets/images/schwerpunkte/allergologie.png"` aus `startseite.json`.
  Neue Bilder gehören nach `src/assets/images/uploads/`.
- Icons: Dateiname eines Tabler-Icons aus `src/icons/` ohne `.svg`.

### Markdown der Rechtstexte

- Abschnitte als `## Überschrift`. Gestaltung (Größe, Abstände) und die
  Unterstreichung von Links kommen von der Seite (`src/components/Rechtstext.astro`),
  Markdown braucht dafür keine Klassen.
- Zeilenumbrüche innerhalb einer Anschrift mit `<br>` am Zeilenende.
- Leiser Nachsatz: `<p class="hinweis">…</p>`; hervorgehobener Kasten:
  `<p class="kasten">…</p>`; kleine Zusatzzeile: `<span class="klein">…</span>`.
  Innerhalb solcher HTML-Absätze wirkt kein Markdown — Links dort als
  `<a href="…">…</a>`, Fettung als `<strong>…</strong>`.
- Kopf (Frontmatter): `title` ist die H1 und Grundlage des Seitentitels,
  `description` die Meta-Description. Nur Datenschutz: `vorspann` (Absatz über
  dem Text) und `stand`.
- **Datenschutz:** `stand` muss wörtlich als „Stand: <Datum>." im letzten
  Absatz stehen, sonst bricht der Build ab.
- Namen, Anschriften und E-Mail-Adressen stehen in den Rechtstexten wörtlich.
  Ändert sich eine Angabe in `site.json` (z. B. die E-Mail-Adresse), müssen
  die drei Markdown-Dateien mitgezogen werden.

## Regeln, die beim Ändern gelten

**Fachliche Freigabe.** Startseiten- und Fachtexte sind Entwürfe von be-on!
und fachlich nicht freigegeben. Vor dem Go-live muss Frau Dr. Jäger jede Seite
gegenlesen — das ist keine Formalie, sondern berufsrechtlich zwingend. Danach
in jeder `leistungen/<slug>.json` das Feld `geprueft` (JJJJ-MM-TT) auf das
Freigabedatum setzen; es steht im `lastReviewed` der strukturierten Daten, ein
falsches Datum wäre dort eine falsche Tatsachenbehauptung.

**Fernbehandlungsverbot.** Die Fachseiten sind allgemeine Gesundheits-
information, keine individuelle Beratung: kein Bezug auf „Ihren Fall", keine
Ferndiagnose, jede Seite endet mit dem Haftungsausschluss
(`allgemein.json` → `haftungsausschluss`). Der Hinweis unter den Sprechstunden
(`startseite.json` → `sprechstunden.hinweis`) ist rechtlich relevant und steht
bewusst dort, wo jemand über eine Kontaktaufnahme nachdenkt, nicht im Footer.
Grundlage: 05_Recht-und-Datenschutz.md, Abschnitt 4.

**Privatanschrift.** `site.json` → `kontakt.anschrift` ist die Privatanschrift,
keine Praxisadresse. Sie steht ausschließlich im Impressum und in der
Datenschutzerklärung (Verantwortliche) — nie im Footer, nie in den
strukturierten Daten, nie in Open Graph. Als Standortsignal würde sie eine
Praxis an einer Adresse behaupten, an der es keine gibt. Die strukturierten
Daten (`strukturierteDaten`) sind deshalb bewusst ohne Anschrift; das kommt in
Phase 2 mit der echten Praxisadresse.

**Telefonnummer.** `kontakt.telefon` ist eine private Festnetznummer, kein
Patiententelefon. Seit dem 02.10.2026 erscheint sie nirgends mehr: nicht im
Impressum, nicht im Footer, nicht in der Datenschutzerklärung. Das Feld bleibt
als Stammdatum stehen; wer es wieder ausgibt, trifft damit eine Entscheidung.
Rechtlich: § 5 Abs. 1 Nr. 2 DDG verlangt neben der E-Mail-Adresse einen Weg zur
schnellen, unmittelbaren Kommunikation. Der EuGH lässt auch einen anderen
zügigen Kanal genügen, verlangt aber einen zweiten Weg — mit der E-Mail allein
ist diese Stelle angreifbar; das gehört in die anwaltliche Prüfung.

**Doctolib.** Freigegeben als dezenter Textlink, niemals eingebettet. Bleibt
mit `doctolib.aktiv: false` aus, bis die Profil-URL vorliegt.

**Impressum** (Pflichtangaben nach § 5 DDG, für den reglementierten Arztberuf
nach § 5 Abs. 1 Nr. 5 DDG; Grundlage 05_Recht-und-Datenschutz.md, Abschnitt 5;
ENTWURF, anwaltlich prüfen lassen). Stand 03.12.2026: Frau Dr. Jäger ist
angestellt. Berufshaftpflicht (§ 2 DL-InfoV) läuft über die Arbeitgeber, eine
USt-IdNr. gibt es nicht — beides fehlt deshalb und kommt mit Eröffnung der
eigenen Praxis dazu. Die Kassenärztliche Vereinigung steht nicht drin: keine
eigene Zulassung, und die Privatpraxis braucht sie auch später nicht. Die
Approbation wurde in Hessen erteilt (Angabe von Frau Dr. Jäger, 03.12.2026).
Kammeranschrift vor Go-live gegen aekno.de prüfen.

**Datenschutz** (Grundlage 05_Recht-und-Datenschutz.md, Abschnitt 6; ENTWURF).
Die Erklärung kann so kurz sein, weil die Architektur datenarm ist: kein
Kontaktformular, keine Reichweitenmessung, keine externen Schriften, Karten
oder Videos, keine Cookies. Jede Zeile hat eine Entsprechung im Build. Kommt
eine Reichweitenmessung oder ein Terminlink dazu, gehört ein eigener Abschnitt
her. Hosting-Vertragspartner ist Cloudflare, Inc. (USA), nicht die deutsche
Tochter — deshalb steht die Drittlandübermittlung drin; prüfen, dass der
Cloudflare-DPA für das Konto gilt. Das Postfach liegt bei Google Workspace;
den Auftragsverarbeitungsvertrag in der Google Admin Console akzeptieren
(Konto → Rechtliches und Compliance). Aufsichtsbehörde ist die am Wohnsitz der
Verantwortlichen.

**Tätigkeitsorte.** Von Frau Dr. Jäger zur Nennung und Verlinkung freigegeben.
Praxisnamen und Adressen stammen von den Praxisseiten, nicht aus ihrer E-Mail
(dort standen Kurzformen) — vor Go-live gegenlesen lassen.

**Vita.** Gruppiert nach 03_Inhalte_Vita-Leistungen.md, Abschnitt 2. Die
Bonner Anstellung 2018–2025 steht bewusst ohne Praxisnamen.

**Leistungsspektrum** (`startseite.json` → `leistungsspektrum.gruppen`).
Die Startseite sortiert die Gruppen alphabetisch (die einzige Ordnung, die man
bei einer überflogenen Schlagwortliste ohne Erklärung findet); neun Gruppen
füllen das dreispaltige Raster genau. Geht die Zahl nicht durch drei auf,
rücken die zwei kürzesten benachbarten Gruppen in eine Zelle.
- *Allergologie* ist eine eigene Gruppe statt zweier Punkte unter „Nase und
  Nebenhöhlen": Die Zusatzbezeichnung führt sie seit 2014; gewünscht in der
  Mail vom 27.09.2026.
- *Individuelle Gesundheitsleistungen* stehen unter ihrem amtlichen Namen,
  nicht als „IGeL". Preise nennt die Seite nicht — sie hängen vom Aufwand ab
  und gehören ins Gespräch.
- *Botulinumtoxin* ist nach dem Wirkstoff benannt, nicht nach einem
  Markennamen und nicht nach einem Einsatzgebiet. Markennamen bleiben draußen:
  § 10 HWG untersagt Publikumswerbung für verschreibungspflichtige
  Arzneimittel, die Berufsordnung verlangt sachliche Information.

**Schwerpunkte** (`startseite.json` → `schwerpunkte.eintraege`). Jeder
Schwerpunkt braucht eine gleichnamige Datei in `leistungen/` (und umgekehrt).
`bild` ist das Hochformat, `bildQuer` dasselbe Motiv eigens quer fotografiert
(nicht beschnitten) für schmale Bildschirme. `bildAlt` beschreibt, was zu sehen
ist, nicht das Thema, und gilt für beide Formate.

**Fachseiten** (`leistungen/<slug>.json`). Aufbau nach 01_Konzept_Phase-1.md,
Abschnitt 6. `erkennen.titel` ist bewusst je Leistung formuliert (bei
Kinder-HNO „Woran Eltern es bemerken"), nicht ein allgemeines „Auf einen
Blick". `reihenfolge` sortiert die Übersicht und „Weitere Schwerpunkte".
`fakten` werden derzeit nicht ausgespielt, bleiben aber für eine spätere
Randspalte oder die Praxisseite in Phase 2 stehen.

**Footer.** Der KI-Hinweis (`allgemein.json` → `fusszeile.kiHinweis`) ist
bewusst auf Bilder eingegrenzt — ein pauschales „Inhalte" würde auf einer
Arztseite die Frage aufwerfen, ob auch die medizinischen Texte so entstanden
sind. Sie sind es nicht.
