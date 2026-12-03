// Tests fuer den Validator. Ausfuehren: npm run worker:test

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkContentPath,
  compareJsonStructure,
  frontmatterKeys,
  isContentPath,
  isUploadPath,
  siblingTemplatePath,
  validateChange,
  validateChangeSet,
} from "../validate.ts";

describe("Pfad-Freigabe", () => {
  it("erlaubt .json und .md unter src/content/", () => {
    assert.equal(isContentPath("src/content/site.json"), true);
    assert.equal(isContentPath("src/content/leistungen/allergologie.json"), true);
    assert.equal(isContentPath("src/content/seiten/impressum.md"), true);
  });

  it("lehnt alles andere ab", () => {
    for (const p of [
      "src/pages/index.astro",
      "src/content/config.ts",
      "src/content.config.ts",
      "src/content/../pages/x.json",
      "src/content/./site.json",
      "/src/content/site.json",
      "src/content//site.json",
      "src/content/.hidden.json",
      "src/content\\site.json",
      "wrangler.jsonc",
      "src/content/site.json.exe",
      "src/content/",
      "src/content/README.md",
      "src/content/leistungen/readme.md",
    ]) {
      assert.equal(isContentPath(p), false, p);
      assert.notEqual(checkContentPath(p), null, p);
    }
  });

  it("erkennt Upload-Pfade, verweist aber auf den Bild-Upload", () => {
    assert.equal(isUploadPath("src/assets/images/uploads/2026-12-wartezimmer.jpg"), true);
    assert.equal(isUploadPath("src/assets/images/uploads/sub/x.jpg"), false);
    assert.equal(isUploadPath("src/assets/images/uploads/x.svg"), false);
    assert.match(checkContentPath("src/assets/images/uploads/2026-12-a.png") ?? "", /Bild-Upload/);
  });

  it("findet eine gleichartige Vorlage im selben Ordner", () => {
    const all = [
      "src/content/site.json",
      "src/content/leistungen/b.json",
      "src/content/leistungen/a.json",
      "src/content/leistungen/sub/c.json",
      "src/content/seiten/impressum.md",
    ];
    assert.equal(siblingTemplatePath("src/content/leistungen/neu.json", all), "src/content/leistungen/a.json");
    assert.equal(siblingTemplatePath("src/content/seiten/neu.json", all), null);
    assert.equal(siblingTemplatePath("src/content/leistungen/a.json", ["src/content/leistungen/a.json"]), null);
  });
});

describe("JSON-Struktur", () => {
  const base = {
    titel: "Allergologie",
    aktiv: true,
    reihenfolge: 3,
    bild: { src: "../../assets/images/a.jpg", alt: "Behandlungsraum" },
    punkte: [{ text: "A" }, { text: "B" }],
    tags: ["x"],
  };

  it("akzeptiert geaenderte Werte und laengere/kuerzere Listen", () => {
    const next = structuredClone(base);
    next.titel = "Allergologie & Allergietests";
    next.reihenfolge = 4;
    next.punkte = [{ text: "A" }, { text: "B" }, { text: "C" }];
    next.tags = [];
    assert.deepEqual(compareJsonStructure(base, next), []);
  });

  it("meldet fehlende und neue Felder", () => {
    const { aktiv: _a, ...missing } = base;
    const errors = compareJsonStructure(base, { ...missing, neu: 1 });
    assert.equal(errors.length, 2);
    assert.match(errors.join(" "), /„aktiv“: Feld fehlt/);
    assert.match(errors.join(" "), /„neu“: Feld ist neu/);
  });

  it("meldet geaenderte Wertarten", () => {
    const errors = compareJsonStructure(base, { ...base, reihenfolge: "3" });
    assert.equal(errors.length, 1);
    assert.match(errors[0]!, /reihenfolge.*vorher Zahl, jetzt Text/);
    assert.equal(compareJsonStructure(base, { ...base, tags: "x" }).length, 1);
    assert.equal(compareJsonStructure(base, { ...base, bild: null }).length, 1);
  });

  it("prueft neue Listeneintraege gegen vorhandene Eintraege", () => {
    const ok = compareJsonStructure(base, { ...base, punkte: [{ text: "Neu" }] });
    assert.deepEqual(ok, []);
    const bad = compareJsonStructure(base, { ...base, punkte: [{ text: "A" }, { txt: "B" }] });
    assert.ok(bad.length >= 1);
    assert.match(bad.join(" "), /punkte\[2\]/);
  });

  it("erlaubt Eintraege nach jeder vorhandenen Bauart", () => {
    const old = { zeiten: [{ tag: "Mo", von: "8:00", bis: "12:00" }, { tag: "Mi", geschlossen: true }] };
    const next = { zeiten: [{ tag: "Di", geschlossen: true }, { tag: "Do", von: "8:00", bis: "18:00" }] };
    assert.deepEqual(compareJsonStructure(old, next), []);
    const bad = { zeiten: [{ tag: "Di", geschlossen: "ja" }] };
    assert.equal(compareJsonStructure(old, bad).length, 1);
  });

  it("prueft verschachtelte Listen", () => {
    const old = { gruppen: [{ name: "A", eintraege: [{ t: "x", n: 1 }] }] };
    assert.deepEqual(compareJsonStructure(old, { gruppen: [{ name: "B", eintraege: [] }] }), []);
    assert.equal(compareJsonStructure(old, { gruppen: [{ name: "B", eintraege: [{ t: "x", n: "1" }] }] }).length, 1);
  });

  it("aendert die Wurzelart nicht", () => {
    assert.equal(compareJsonStructure({ a: 1 }, [{ a: 1 }]).length, 1);
  });
});

describe("Frontmatter", () => {
  const md = "---\ntitle: Impressum\nbeschreibung: \"Angaben\"\nliste:\n  - a\n  - b\n---\n\n# Impressum\n\nText\n";

  it("liest die Schluessel der obersten Ebene", () => {
    assert.deepEqual(frontmatterKeys(md), ["title", "beschreibung", "liste"]);
    assert.equal(frontmatterKeys("# Ohne Kopf"), null);
    assert.deepEqual(frontmatterKeys("---\n---\nText"), []);
    assert.deepEqual(frontmatterKeys("---\r\ntitle: x\r\n---\r\nText"), ["title"]);
  });

  it("akzeptiert geaenderten Text bei gleichem Kopfbereich", () => {
    const next = md.replace("Text", "Neuer Text mit Umlauten: äöü ß");
    assert.deepEqual(validateChange("src/content/seiten/impressum.md", next, { before: md }), []);
  });

  it("meldet fehlende, neue oder kaputte Kopfbereiche", () => {
    const missing = md.replace('beschreibung: "Angaben"\n', "");
    assert.match(validateChange("src/content/seiten/impressum.md", missing, { before: md }).join(" "), /„beschreibung“ fehlt/);
    const extra = md.replace("title: Impressum\n", "title: Impressum\nautor: X\n");
    assert.match(validateChange("src/content/seiten/impressum.md", extra, { before: md }).join(" "), /„autor“ ist neu/);
    const broken = md.replace(/^---\n/, "");
    assert.match(validateChange("src/content/seiten/impressum.md", broken, { before: md }).join(" "), /fehlt oder ist beschädigt/);
  });
});

describe("validateChange", () => {
  const site = JSON.stringify({ name: "Praxis", hinweis: "", bild: "../assets/images/hero.jpg" }, null, 2) + "\n";
  const existing = new Set([
    "src/content/site.json",
    "src/content/leistungen/a.json",
    "src/content/leistungen/b.json",
    "src/assets/images/hero.jpg",
    "src/assets/images/uploads/2026-12-neu.jpg",
  ]);

  it("lehnt ungueltiges JSON ab", () => {
    const errors = validateChange("src/content/site.json", "{ name: 1", { before: site });
    assert.match(errors[0]!, /Kein gültiges JSON/);
  });

  it("prueft Bildverweise gegen vorhandene Dateien", () => {
    const ok = JSON.stringify({ name: "Praxis", hinweis: "", bild: "../assets/images/uploads/2026-12-neu.jpg" });
    assert.deepEqual(validateChange("src/content/site.json", ok, { before: site, existingPaths: existing }), []);
    const bad = JSON.stringify({ name: "Praxis", hinweis: "", bild: "../assets/images/fehlt.jpg" });
    assert.match(
      validateChange("src/content/site.json", bad, { before: site, existingPaths: existing }).join(" "),
      /Bild „..\/assets\/images\/fehlt.jpg“ gibt es nicht/,
    );
  });

  it("erlaubt neue Dateien nur mit Vorlage im Ordner", () => {
    const tpl = JSON.stringify({ titel: "A", text: "x" });
    const neu = JSON.stringify({ titel: "Neu", text: "y" });
    assert.deepEqual(validateChange("src/content/leistungen/neu.json", neu, { before: null, template: tpl }), []);
    assert.match(validateChange("src/content/neu.json", neu, { before: null }).join(" "), /Neue Dateien/);
  });

  it("erlaubt Loeschen nur in Sammlungen mit weiteren Dateien", () => {
    assert.deepEqual(
      validateChange("src/content/leistungen/a.json", null, { before: "{}", existingPaths: existing }),
      [],
    );
    assert.match(
      validateChange("src/content/site.json", null, { before: site, existingPaths: existing }).join(" "),
      /kann nicht gelöscht werden/,
    );
    assert.match(validateChange("src/content/leistungen/x.json", null, { before: null }).join(" "), /existiert nicht/);
  });

  it("lehnt leere Dateien ab", () => {
    assert.match(validateChange("src/content/site.json", "  \n", { before: site }).join(" "), /leer/);
  });
});

describe("validateChangeSet", () => {
  it("prueft Form, Pfade und Dubletten", () => {
    assert.deepEqual(validateChangeSet([{ path: "src/content/site.json", after: "{}" }]), []);
    assert.equal(validateChangeSet([]).length, 1);
    assert.equal(validateChangeSet("x").length, 1);
    assert.equal(validateChangeSet([{ path: "src/pages/x.astro", after: "" }]).length, 1);
    assert.equal(validateChangeSet([{ path: "src/content/site.json", after: 5 }]).length, 1);
    const dup = validateChangeSet([
      { path: "src/content/site.json", after: "{}" },
      { path: "src/content/site.json", after: null },
    ]);
    assert.match(dup.join(" "), /doppelt/);
    assert.equal(validateChangeSet(Array.from({ length: 51 }, (_, i) => ({ path: `src/content/a${i}.json`, after: "{}" }))).length, 1);
  });
});
