// Antwort-Helfer und ein Fehlertyp, der direkt zur HTTP-Antwort wird.

export class HttpError extends Error {
  readonly status: number;
  readonly extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      // Admin-Antworten enthalten Entwuerfe und E-Mail-Adressen - nie cachen.
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export function errorResponse(status: number, message: string, extra?: Record<string, unknown>): Response {
  return json({ error: message, ...extra }, status);
}

/** Liest einen JSON-Body; alles andere ist ein 400 mit deutscher Meldung. */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "Bitte die Daten als JSON senden.");
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "Die Anfrage enthält kein gültiges JSON.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Die Anfrage enthält kein gültiges JSON-Objekt.");
  }
  return body as Record<string, unknown>;
}

export const SHA_RE = /^[0-9a-f]{40}$/;
