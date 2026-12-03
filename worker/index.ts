// Einstieg des Redaktions-Workers (edit.hnojaeger.de, worker/wrangler.jsonc).
// Dank assets.run_worker_first kommen hier nur Anfragen auf /api/* an; die
// Oberflaeche in worker/public liefert Cloudflare direkt aus. Die Website
// hnojaeger.de ist ein eigener Worker ohne Script.

import * as api from "./api.ts";
import { assertSameOrigin, authenticate } from "./auth.ts";
import type { Env } from "./env.ts";
import { GitHubError } from "./github.ts";
import { HttpError, errorResponse } from "./http.ts";

async function route(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.replace(/\/+$/, "");
  if (path !== "/api/admin" && !path.startsWith("/api/admin/")) {
    return errorResponse(404, "Nicht gefunden.");
  }

  // Erst anmelden, dann routen: Auch unbekannte Admin-Pfade verraten ohne
  // Anmeldung nichts.
  const user = await authenticate(request, env);
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") assertSameOrigin(request);

  const sub = path.slice("/api/admin".length) || "/";
  const get = method === "GET" || method === "HEAD";
  const post = method === "POST";

  if (sub === "/me" && get) return api.me(user);
  if (sub === "/files" && get) return api.files(env);
  if (sub === "/propose" && post) return api.propose(request, env);
  if (sub === "/publish" && post) return api.publish(request, env, user);
  if (sub === "/history" && get) return api.history(env, url);
  if (sub === "/restore" && post) return api.restore(request, env);
  if (sub === "/upload" && post) return api.upload(request, env, user);
  const detail = /^\/history\/([0-9a-fA-F]{7,40})$/.exec(sub);
  if (detail && get) return api.historyDetail(env, detail[1]!.toLowerCase());

  const known = ["/me", "/files", "/propose", "/publish", "/history", "/restore", "/upload"];
  if (detail || known.includes(sub)) return errorResponse(405, "Methode nicht erlaubt.");
  return errorResponse(404, "Nicht gefunden.");
}

function toErrorResponse(err: unknown): Response {
  if (err instanceof HttpError) return errorResponse(err.status, err.message, err.extra);
  if (err instanceof GitHubError) {
    console.error("GitHub-Fehler:", err.message);
    if (err.rateLimited) {
      return errorResponse(503, "GitHub-Anfragelimit erreicht – bitte in einigen Minuten noch einmal versuchen.");
    }
    if (err.status === 401) {
      return errorResponse(502, "GitHub hat den Zugang abgelehnt – bitte den GitHub-Token prüfen.");
    }
    if (err.status === 403 || err.status === 404) {
      return errorResponse(
        502,
        "GitHub verweigert den Zugriff auf das Repository – bitte Token-Rechte und GITHUB_REPO prüfen.",
      );
    }
    if (err.status === 409 || err.status === 422) {
      return errorResponse(409, "GitHub hat die Änderung abgelehnt (Branch geschützt oder geändert). Bitte neu versuchen.");
    }
    return errorResponse(502, "Fehler bei der Verbindung zu GitHub – bitte noch einmal versuchen.");
  }
  console.error("Unerwarteter Fehler:", err);
  return errorResponse(500, "Interner Fehler – bitte später noch einmal versuchen.");
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    // Sicherheitsnetz: Sollte doch eine Nicht-API-Anfrage hier landen, liefert
    // die Asset-Bindung die Website aus wie ohne Script.
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, url);
    } catch (err) {
      return toErrorResponse(err);
    }
  },
} satisfies ExportedHandler<Env>;
