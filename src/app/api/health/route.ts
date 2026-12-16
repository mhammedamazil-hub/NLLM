/**
 * Platform healthcheck. Marginalia is a browser-only application: it has no
 * backend of its own, so this endpoint deliberately does not touch any
 * database or external service.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ ok: true, app: "marginalia", mode: "client-only" });
}
