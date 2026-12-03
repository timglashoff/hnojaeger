// Bindings und Variablen des Workers. Von Hand gepflegt statt per
// "wrangler types" erzeugt, weil Geheimnisse dort nur auftauchen, wenn
// zufaellig eine .dev.vars herumliegt - so bleibt der Typ stabil.
// Die Laufzeit-Typen (Fetcher, Request, ...) kommen aus worker-configuration.d.ts.

export interface Env {
  ASSETS: Fetcher;

  // wrangler.jsonc "vars"
  GITHUB_REPO: string;
  GITHUB_BRANCH: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;

  // Secrets ("npx wrangler secret put ...") bzw. lokal .dev.vars
  ANTHROPIC_API_KEY?: string;
  GITHUB_TOKEN?: string;
  /** Nur lokal: "true" schaltet die Anmeldung ab (und nur auf localhost). */
  DEV_ALLOW_UNAUTH?: string;
}
