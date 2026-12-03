/**
 * Zugriff auf die Inhaltssammlungen (src/content.config.ts).
 *
 * Seiten und Komponenten lesen ihre Texte ausschließlich hierüber. Alles,
 * was sich berechnen lässt — Sortierung, zusammengesetzte Titel, Prüfungen
 * auf Vollständigkeit —, steht hier bzw. in den Seiten, nicht in den Daten.
 */
import { getCollection, getEntry, type CollectionEntry } from 'astro:content';

const fehlt = (datei: string): never => {
  throw new Error(`Inhalt fehlt: src/content/${datei}`);
};

/** Stammdaten aus src/content/site.json. */
export async function stammdaten() {
  return (await getEntry('site', 'site'))?.data ?? fehlt('site.json');
}

/** Startseite aus src/content/startseite.json. */
export async function startseite() {
  return (await getEntry('startseite', 'startseite'))?.data ?? fehlt('startseite.json');
}

/** Kopf, Fuß und Kleintexte aus src/content/allgemein.json. */
export async function allgemein() {
  return (await getEntry('allgemein', 'allgemein'))?.data ?? fehlt('allgemein.json');
}

export type Schwerpunkt = CollectionEntry<'startseite'>['data']['schwerpunkte']['eintraege'][number];
export type Leistung = CollectionEntry<'leistungen'>['data'] & { slug: string };

/** Die Schwerpunkte der Startseite — tragen Bilder, Kicker und Alt-Texte. */
export async function schwerpunkte(): Promise<Schwerpunkt[]> {
  return (await startseite()).schwerpunkte.eintraege;
}

/**
 * Alle Leistungsseiten, sortiert nach `reihenfolge`. Der Slug ist der
 * Dateiname in src/content/leistungen/.
 *
 * Jede Leistungsseite braucht ihr Bild aus den Schwerpunkten der Startseite;
 * fehlt es, bricht der Build mit einer verständlichen Meldung ab statt mit
 * einem Fehler irgendwo im Template.
 */
export async function leistungenSortiert(): Promise<Leistung[]> {
  const eintraege = await getCollection('leistungen');
  const bilder = new Set((await schwerpunkte()).map((s) => s.slug));
  for (const e of eintraege) {
    if (!bilder.has(e.id)) {
      throw new Error(
        `Leistung „${e.id}" hat keinen Schwerpunkt mit slug "${e.id}" in src/content/startseite.json (dort stehen Bild und Kicker).`
      );
    }
  }
  return eintraege
    .map((e) => ({ ...e.data, slug: e.id }))
    .sort((a, b) => a.reihenfolge - b.reihenfolge);
}

/** Schwerpunkt (Bild, Kicker, Alt-Text) zu einem Slug. */
export async function schwerpunktZu(slug: string): Promise<Schwerpunkt> {
  const s = (await schwerpunkte()).find((x) => x.slug === slug);
  if (!s) throw new Error(`Kein Schwerpunkt mit slug "${slug}" in src/content/startseite.json.`);
  return s;
}

/** Rechtstext aus src/content/seiten/<id>.md. */
export async function seite(id: 'impressum' | 'datenschutz' | 'gesundheitsinformationen') {
  return (await getEntry('seiten', id)) ?? fehlt(`seiten/${id}.md`);
}
