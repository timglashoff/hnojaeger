/**
 * Stammdaten. Einzige Quelle für Name, Kontakt und Tätigkeitsorte —
 * damit Seite, Impressum und strukturierte Daten nicht auseinanderlaufen.
 */

export const site = {
  url: 'https://hnojaeger.de',
  locale: 'de-DE',
  name: 'Dr. med. Anne Jäger',
  nameShort: 'Dr. Anne Jäger',
  role: 'Fachärztin für Hals-Nasen-Ohrenheilkunde',
  roleLong: 'Fachärztin für HNO-Heilkunde, Allergologie und Präventivmedizin',
  roleShort: 'HNO-Fachärztin',
} as const;

export const kontakt = {
  email: 'kontakt@hnojaeger.de',
  /**
   * Festnetz — private Nummer, kein Patiententelefon. Seit dem 02.10.2026
   * erscheint sie auf der Website nirgends mehr: nicht im Impressum, nicht im
   * Footer, nicht in der Datenschutzerklärung. Das Feld bleibt als Stammdatum
   * stehen; wer es wieder ausgibt, trifft damit eine Entscheidung.
   */
  telefon: '0228 94770078',
  telefonHref: '+4922894770078',
  anschrift: {
    strasse: 'Königstraße 31',
    plz: '53115',
    ort: 'Bonn',
    land: 'DE',
  },
} as const;

/**
 * Aktuelle Anstellungen. Von Frau Dr. Jäger zur Nennung und Verlinkung freigegeben.
 * Praxisnamen und Adressen sind von den Praxisseiten übernommen, nicht aus der
 * E-Mail — dort standen Kurzformen. Vor Go-live von Frau Dr. Jäger gegenlesen lassen.
 */
export const taetigkeitsorte = [
  {
    praxis: 'HNO Rodenkirchen',
    inhaber: 'Prof. Dr. med. Stefanie Jansen und Prof. Dr. med. Jan-Christoffer Lüers',
    ort: 'Köln-Rodenkirchen',
    seit: 'seit Januar 2026',
    schwerpunkt: 'Schlafmedizinische Diagnostik, allgemeine HNO-Heilkunde',
    url: 'https://hno-rodenkirchen.de/',
  },
  {
    praxis: 'HNO Zentrum Hennef',
    inhaber: 'Dr. med. Tobias van Bremen und Dr. med. Stephan Westermann',
    ort: 'Hennef',
    seit: 'seit März 2026',
    schwerpunkt: 'Allgemeine HNO-Heilkunde, Allergologie, Kinder-HNO',
    url: 'https://hno-zentrum-hennef.de/',
  },
] as const;

/** Doctolib-Profil — freigegeben, als dezenter Textlink, niemals eingebettet. */
export const doctolib = {
  aktiv: false,          // auf true, sobald die Profil-URL vorliegt
  url: '',               // TODO: Doctolib-Profil-URL ergänzen
  label: 'Termin online vereinbaren',
} as const;

export const kammer = {
  name: 'Ärztekammer Nordrhein',
  url: 'https://www.aekno.de',
  /* Anschrift vor Go-live gegen aekno.de gegenprüfen. */
  strasse: 'Tersteegenstraße 9',
  plz: '40474',
  ort: 'Düsseldorf',
} as const;

/**
 * Angaben, die nur das Impressum trägt. Bewusst von `kontakt` getrennt: Die
 * Anschrift darf ausschließlich hier erscheinen — nicht im Footer, nicht in den
 * strukturierten Daten. Siehe 05_Recht-und-Datenschutz.md, Abschnitt 5.
 *
 * Berufshaftpflicht und USt-IdNr. entfallen, solange Frau Dr. Jäger angestellt
 * ist: Sie ist über die Arbeitgeber versichert und rechnet nicht selbst ab.
 * Beides kommt mit Eröffnung der eigenen Praxis dazu (siehe Kopf von
 * impressum.astro).
 */
export const impressum = {
  berufsbezeichnung: 'Ärztin · Fachärztin für Hals-Nasen-Ohrenheilkunde',
  verliehenIn: 'Bundesrepublik Deutschland',
  /** Approbation in Hessen erteilt — Angabe von Frau Dr. Jäger, 03.12.2026. */
  approbationsbehoerde: {
    name: 'Hessisches Landesamt für Gesundheit und Pflege (HLfGP)',
    postanschrift: 'Postfach 12 01 42',
    plzOrt: '64238 Darmstadt',
  },
} as const;

/** Zuständige Datenschutzaufsicht am Wohnsitz der Verantwortlichen. */
export const aufsichtsbehoerde = {
  name: 'Landesbeauftragte für Datenschutz und Informationsfreiheit Nordrhein-Westfalen',
  kurz: 'LDI NRW',
  strasse: 'Kavalleriestraße 2–4',
  plz: '40213',
  ort: 'Düsseldorf',
  url: 'https://www.ldi.nrw.de',
} as const;

/**
 * Hosting. Steht in der Datenschutzerklärung, weil beim Abruf zwangsläufig
 * IP-Adressen verarbeitet werden. Vertragspartner und Auftragsverarbeiter ist
 * Cloudflare, Inc. (USA), nicht die deutsche Tochter — deshalb steht in der
 * Erklärung auch die Drittlandübermittlung. Prüfen, dass der
 * Auftragsverarbeitungsvertrag (Cloudflare DPA) für das Konto gilt.
 */
export const hosting = {
  anbieter: 'Cloudflare, Inc.',
  anschrift: '101 Townsend St., San Francisco, CA 94107, USA',
  url: 'https://www.cloudflare.com/de-de/privacypolicy/',
} as const;

/**
 * E-Mail-Anbieter für kontakt@hnojaeger.de (MX zeigt auf Google). Der
 * Auftragsverarbeitungsvertrag wird in der Google Admin Console akzeptiert
 * (Konto → Rechtliches und Compliance) — prüfen, dass das geschehen ist.
 */
export const emailAnbieter = {
  dienst: 'Google Workspace',
  anbieter: 'Google Ireland Limited',
  anschrift: 'Gordon House, Barrow Street, Dublin 4, Irland',
  url: 'https://policies.google.com/privacy?hl=de',
} as const;
