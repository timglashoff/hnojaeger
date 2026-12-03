// Anmeldung ueber Cloudflare Access. Access sperrt /admin* und /api/admin*
// schon am Rand; der Worker prueft das signierte JWT trotzdem selbst, damit
// ein Fehler in der Access-Konfiguration (z. B. Pfad vergessen) nicht das
// Veroeffentlichen fuer jeden oeffnet. Grundsatz: im Zweifel 403.

import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Env } from "./env.ts";
import { HttpError } from "./http.ts";

export interface User {
  email: string;
}

// JWKS je Team-Domain im Isolate zwischenspeichern; jose cached die Schluessel
// selbst und laedt nur bei unbekannter Key-ID neu (Schluesselrotation).
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function normalizeTeamDomain(raw: string): string {
  return raw.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

const LOOPBACK = new Set(["127.0.0.1", "::1"]);

export async function authenticate(request: Request, env: Env): Promise<User> {
  const teamDomain = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN ?? "");
  const aud = (env.ACCESS_AUD ?? "").trim();

  if (teamDomain && aud) {
    const token = request.headers.get("cf-access-jwt-assertion");
    if (!token) throw new HttpError(403, "Nicht angemeldet. Bitte über die Admin-Seite anmelden.");
    let jwks = jwksCache.get(teamDomain);
    if (!jwks) {
      jwks = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
      jwksCache.set(teamDomain, jwks);
    }
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: `https://${teamDomain}`,
        audience: aud,
        algorithms: ["RS256"],
      });
      const email = typeof payload.email === "string" ? payload.email.trim() : "";
      // Service-Tokens haben keine E-Mail - fuer Commits brauchen wir aber eine Person.
      if (!/^[^\s@<>]+@[^\s@<>]+$/.test(email)) {
        throw new HttpError(403, "Die Anmeldung enthält keine E-Mail-Adresse.");
      }
      return { email };
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.warn("Access-JWT ungueltig:", (err as Error).name);
      throw new HttpError(403, "Anmeldung ungültig oder abgelaufen. Bitte die Seite neu laden.");
    }
  }

  if (teamDomain || aud) {
    // Halb konfiguriert ist ein Fehler, kein Freifahrtschein.
    throw new HttpError(403, "Die Anmeldung ist nicht vollständig eingerichtet (ACCESS_TEAM_DOMAIN und ACCESS_AUD).");
  }

  // Lokale Entwicklung: nur mit ausdruecklichem Schalter UND nur, wenn die
  // Anfrage von diesem Rechner kommt. Die URL taugt dafuer nicht (wrangler dev
  // schreibt sie auf die Produktionsdomain um), CF-Connecting-IP schon: In
  // Produktion setzt Cloudflare dort die echte Client-IP, nie Loopback. So
  // oeffnet ein versehentlich gesetztes DEV_ALLOW_UNAUTH in Produktion nichts.
  const clientIp = request.headers.get("cf-connecting-ip") ?? "";
  if (env.DEV_ALLOW_UNAUTH === "true" && LOOPBACK.has(clientIp)) {
    return { email: "dev@localhost" };
  }
  throw new HttpError(403, "Die Anmeldung ist nicht eingerichtet. Zugriff verweigert.");
}

/**
 * Schutz vor Cross-Site-Anfragen: Schreibende Anfragen muessen von derselben
 * Herkunft kommen. Der Access-Cookie wuerde sonst auch bei einem fremden
 * Formular mitgeschickt.
 */
export function assertSameOrigin(request: Request): void {
  // Moderne Browser senden Sec-Fetch-Site immer; das ist die verlaesslichste Angabe.
  const site = request.headers.get("sec-fetch-site");
  if (site) {
    if (site === "same-origin" || site === "none") return;
    throw new HttpError(403, "Anfrage von fremder Seite abgelehnt.");
  }
  // Aeltere Browser: Origin mit dem Host vergleichen.
  const origin = request.headers.get("origin");
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host;
    } catch {
      /* ungueltige Origin -> unten abgelehnt */
    }
    if (originHost !== new URL(request.url).host) {
      throw new HttpError(403, "Anfrage von fremder Seite abgelehnt.");
    }
  }
}
