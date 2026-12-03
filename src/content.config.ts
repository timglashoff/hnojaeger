/**
 * Inhaltssammlungen. Sämtliche redigierbaren Texte und Stammdaten der Seite
 * liegen als JSON bzw. Markdown unter `src/content/` — der Code liest sie nur.
 * Wer Inhalte ändert, ändert ausschließlich diese Dateien; die Schemas hier
 * fangen fehlende oder falsch geschriebene Pflichtfelder beim Build ab.
 *
 * Hintergrund zu einzelnen Feldern und Entscheidungen: src/content/README.md.
 *
 * Bilder stehen mit Pfad RELATIV ZUR INHALTSDATEI, z. B.
 * "../assets/images/schwerpunkte/allergologie.png" aus src/content/startseite.json.
 * Neu hochgeladene Bilder gehören nach src/assets/images/uploads/.
 */
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

/** Eine Datei = ein Eintrag; die ID ist der Dateiname ohne Endung. */
const einzeldatei = (datei: string) => glob({ pattern: datei, base: './src/content' });

/* ------------------------------------------------------------- Stammdaten */

const site = defineCollection({
  loader: einzeldatei('site.json'),
  schema: z.object({
    site: z.object({
      url: z.url(),
      locale: z.string(),
      name: z.string(),
      nameShort: z.string(),
      role: z.string(),
      roleLong: z.string(),
      roleShort: z.string(),
    }),
    kontakt: z.object({
      email: z.email(),
      telefon: z
        .string()
        .describe(
          'Private Festnetznummer, kein Patiententelefon. Seit dem 02.10.2026 erscheint sie auf der Website nirgends mehr. Das Feld bleibt als Stammdatum stehen; wer es wieder ausgibt, trifft damit eine Entscheidung.'
        ),
      telefonHref: z.string(),
      anschrift: z
        .object({
          strasse: z.string(),
          plz: z.string(),
          ort: z.string(),
          land: z.string(),
        })
        .describe(
          'Privatanschrift. Darf ausschließlich im Impressum und in der Datenschutzerklärung (Verantwortliche) stehen — nie im Footer, nie in strukturierten Daten. Wird nirgends automatisch ausgegeben; der Text dort steht in src/content/seiten/*.md.'
        ),
    }),
    taetigkeitsorte: z
      .array(
        z.object({
          praxis: z.string(),
          inhaber: z.string(),
          ort: z.string(),
          seit: z.string(),
          schwerpunkt: z.string(),
          url: z.string(),
        })
      )
      .describe('Aktuelle Anstellungen, von Frau Dr. Jäger zur Nennung und Verlinkung freigegeben.'),
    doctolib: z
      .object({
        aktiv: z.boolean(),
        url: z.string(),
        label: z.string(),
      })
      .describe(
        'Doctolib-Profil — als dezenter Textlink, niemals eingebettet. Bleibt aus (aktiv: false), bis die Profil-URL vorliegt.'
      ),
    kammer: z.object({
      name: z.string(),
      url: z.url(),
      strasse: z.string(),
      plz: z.string(),
      ort: z.string(),
    }),
    impressum: z
      .object({
        berufsbezeichnung: z.string(),
        verliehenIn: z.string(),
        approbationsbehoerde: z.object({
          name: z.string(),
          postanschrift: z.string(),
          plzOrt: z.string(),
        }),
      })
      .describe('Nachschlagewert. Sichtbar ist allein der Text in src/content/seiten/impressum.md.'),
    aufsichtsbehoerde: z
      .object({
        name: z.string(),
        kurz: z.string(),
        strasse: z.string(),
        plz: z.string(),
        ort: z.string(),
        url: z.url(),
      })
      .describe('Nachschlagewert. Sichtbar ist allein der Text in src/content/seiten/datenschutz.md.'),
    hosting: z
      .object({
        anbieter: z.string(),
        anschrift: z.string(),
        url: z.url(),
      })
      .describe('Nachschlagewert. Sichtbar ist allein der Text in src/content/seiten/datenschutz.md.'),
    emailAnbieter: z
      .object({
        dienst: z.string(),
        anbieter: z.string(),
        anschrift: z.string(),
        url: z.url(),
      })
      .describe('Nachschlagewert. Sichtbar ist allein der Text in src/content/seiten/datenschutz.md.'),
    strukturierteDaten: z
      .object({
        namenszusatz: z.string(),
        vorname: z.string(),
        nachname: z.string(),
        beschreibung: z.string(),
        sprachen: z.array(z.string()),
        fachgebiete: z
          .array(z.string())
          .describe('knowsAbout; die Titel der Schwerpunkte hängt der Code selbst an.'),
        hochschule: z.string(),
        nachweise: z.array(z.object({ kategorie: z.string(), name: z.string() })),
      })
      .describe(
        'Nur für die strukturierten Daten (JSON-LD) der Startseite, nicht sichtbar. Bewusst ohne Anschrift.'
      ),
  }),
});

/* -------------------------------------------------------------- Startseite */

const abschnitt = { label: z.string(), titel: z.string() };

const startseite = defineCollection({
  loader: einzeldatei('startseite.json'),
  schema: ({ image }) =>
    z.object({
      title: z.string(),
      description: z.string(),
      hero: z.object({ lead: z.string() }),
      statement: z.object({ label: z.string(), zitat: z.string() }),
      schwerpunkte: z.object({
        ...abschnitt,
        eintraege: z
          .array(
            z.object({
              slug: z.string().describe('Muss einer Datei in src/content/leistungen/ entsprechen.'),
              titel: z.string(),
              kurz: z.string(),
              kurztext: z.string().describe('Kurzfassung für Layouts mit schmalen Spalten.'),
              text: z.string(),
              icon: z.string().describe('Tabler-Icon aus src/icons/, ohne Endung.'),
              bild: image().describe('Hochformat.'),
              bildQuer: image().describe(
                'Dasselbe Motiv im Querformat, eigens fotografiert statt beschnitten. Der Hero der Leistungsseiten zeigt es auf schmalen Bildschirmen.'
              ),
              bildAlt: z
                .string()
                .describe('Beschreibt, was zu sehen ist — nicht das Thema. Gilt für beide Formate.'),
            })
          )
          .describe('Reihenfolge = Reihenfolge auf der Startseite.'),
      }),
      leistungsspektrum: z.object({
        ...abschnitt,
        gruppen: z
          .array(
            z.object({
              titel: z.string(),
              icon: z.string().describe('Tabler-Icon aus src/icons/, ohne Endung.'),
              punkte: z.array(z.string()),
            })
          )
          .describe('Die Startseite sortiert die Gruppen selbst alphabetisch.'),
      }),
      vita: z.object({
        ...abschnitt,
        gruppen: z.array(
          z.object({
            titel: z.string(),
            stationen: z.array(
              z.object({ jahr: z.string(), text: z.string(), ort: z.string().optional() })
            ),
          })
        ),
        qualifikationen: z.array(z.string()),
      }),
      sprechstunden: z.object({ ...abschnitt, hinweis: z.string() }),
    }),
});

/* ------------------------------------------------------------ Leistungen */

const leistungen = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/leistungen' }),
  schema: z.object({
    reihenfolge: z.number().int().describe('Sortierung auf der Übersichtsseite und unter „Weitere Schwerpunkte".'),
    navTitel: z.string(),
    title: z.string(),
    description: z.string(),
    h1: z.string(),
    lead: z.string(),
    teaser: z.string().describe('Kurz für die Übersichtsseite.'),
    geprueft: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .describe('Datum der letzten fachlichen Prüfung (JJJJ-MM-TT). Beim Freigeben setzen; steht nur in den strukturierten Daten (lastReviewed).'),
    erkennen: z.object({ titel: z.string(), punkte: z.array(z.string()) }),
    vorgehen: z.object({ titel: z.string(), absaetze: z.array(z.string()) }),
    ursachen: z.object({ titel: z.string(), absaetze: z.array(z.string()) }),
    abklaeren: z.object({ titel: z.string(), text: z.string(), punkte: z.array(z.string()) }),
    faq: z.array(z.object({ frage: z.string(), antwort: z.string() })),
    fakten: z
      .array(z.object({ label: z.string(), wert: z.string() }))
      .describe('Eckdaten. DERZEIT NICHT AUSGESPIELT — bleiben für eine spätere Randspalte stehen.'),
  }),
});

/* ------------------------------------------------- Rechtstexte (Markdown) */

const seiten = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/seiten' }),
  schema: z.object({
    title: z.string().describe('Überschrift (H1); der Seitentitel bekommt den Namen angehängt.'),
    description: z.string(),
    vorspann: z.string().optional().describe('Einleitender Absatz über dem Text (nur Datenschutz).'),
    stand: z
      .string()
      .optional()
      .describe('Nur Datenschutz: muss wörtlich mit „Stand: …" im letzten Absatz übereinstimmen.'),
  }),
});

/* ------------------------------------------------- Kopf, Fuß, Kleintexte */

const verweis = z.object({ text: z.string(), href: z.string() });

const allgemein = defineCollection({
  loader: einzeldatei('allgemein.json'),
  schema: z.object({
    kopfzeile: z.object({ navigation: z.array(verweis) }),
    fusszeile: z.object({
      kontaktLabel: z.string(),
      kammerLabel: z.string(),
      kammerVortext: z.string(),
      rechtlichesLabel: z.string(),
      rechtliches: z.array(verweis),
      kiHinweis: z.string(),
    }),
    haftungsausschluss: z.object({
      text: z.string(),
      verweisVortext: z.string(),
      verweisText: z.string(),
      verweisHref: z.string(),
    }),
    leistungsseite: z.object({
      zurueckText: z.string(),
      faqLabel: z.string(),
      faqTitelZusatz: z.string(),
      weitereLabel: z.string(),
    }),
    leistungsuebersicht: z.object({
      title: z.string(),
      description: z.string(),
      label: z.string(),
      h1: z.string(),
      lead: z.string(),
      schwerpunkteLabel: z.string(),
      schwerpunkteTitel: z.string(),
      karteLinkText: z.string(),
      spektrumLabel: z.string(),
      spektrumTitel: z.string(),
      hinweis: z.string(),
    }),
    fehlerseite: z.object({
      title: z.string(),
      description: z.string(),
      label: z.string(),
      h1: z.string(),
      text: z.string(),
      linkText: z.string(),
    }),
  }),
});

export const collections = { site, startseite, leistungen, seiten, allgemein };
