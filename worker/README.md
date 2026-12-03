# Redaktion – edit.hnojaeger.de

Eigener Worker `hnojaeger-edit`, getrennt von der Website. Die Praxis
beschreibt dort eine Änderung in eigenen Worten, Claude setzt sie in den
Dateien unter `src/content/` um, nach der Vorschau wird sie als Commit auf
`main` veröffentlicht. Cloudflare baut daraufhin die Website neu (ca. 1 Min).

| Teil | Ort |
|---|---|
| Oberfläche | `worker/public/` (statisch, ohne Build) |
| API | `worker/*.ts`, nur `/api/admin/*` |
| Konfiguration | `worker/wrangler.jsonc` |
| Tests | `worker/test/` – `npm run worker:test` |

## Einrichten (einmalig)

1. **Anthropic:** In der Console einen Workspace „hnojaeger“ mit
   monatlichem Ausgabenlimit anlegen, Schlüssel erzeugen:
   `npx wrangler secret put ANTHROPIC_API_KEY -c worker/wrangler.jsonc`
2. **GitHub:** Fine-grained Token nur für `timglashoff/hnojaeger`,
   Berechtigung „Contents: Read and write“:
   `npx wrangler secret put GITHUB_TOKEN -c worker/wrangler.jsonc`
3. **Deploy:** `npm run worker:deploy` – legt auch die Custom Domain
   `edit.hnojaeger.de` an.
4. **Cloudflare Access:** Zero Trust → Access → Anwendung (self-hosted) für
   den Hostnamen `edit.hnojaeger.de`, Richtlinie „E-Mail ist eine von …“,
   Anmeldung per Einmal-Code. Team-Domain und Audience-Tag (AUD) in
   `worker/wrangler.jsonc` unter `vars` eintragen und erneut deployen.
   Solange beide leer sind, lehnt die API alles mit 403 ab.

Die Secrets überleben jeden Deploy; `vars` kommen immer aus der Datei.

## Lokal ausprobieren

- Nur Oberfläche, mit Beispieldaten: `npm run worker:dev`, dann
  `http://localhost:8787/?mock=1`
- Mit echter API: `worker/.dev.vars` aus `worker/.dev.vars.example`
  anlegen (Schlüssel eintragen, `DEV_ALLOW_UNAUTH=true` gilt nur auf
  localhost). Achtung: Veröffentlichen schreibt dann wirklich auf `main`.

## Gut zu wissen

- Jede Änderung, jedes hochgeladene Bild und jede Wiederherstellung ist ein
  Commit auf `main` – der Verlauf in der Oberfläche ist die Git-Historie.
- Bricht eine Änderung das Schema in `src/content.config.ts`, schlägt der
  Build fehl und die alte Version bleibt online.
- Free-Plan von Workers: 10 ms CPU pro Aufruf. Große Bilder und lange
  Vorschläge können das überschreiten; mit Workers Paid entfällt die Grenze.
