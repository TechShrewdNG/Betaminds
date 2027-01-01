/**
 * Liveness probe for a host's health check (Coolify, a load balancer, etc).
 * Deliberately does nothing but confirm the server is up — no DB call, so it
 * stays fast and green even if Postgres is briefly unreachable.
 */
export async function GET() {
  return Response.json({ status: "ok" });
}
