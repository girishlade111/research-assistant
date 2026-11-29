import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const PUBLIC_API_ALLOWLIST = new Set([
  "/api/health",
  "/api/auth/session",
]);

const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function isSameOriginProxyRequest(req: NextRequest): boolean {
  const secFetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite === "cross-site") {
    return false;
  }
  const origin = req.headers.get("origin");
  if (!origin) return true;
  const host = req.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function isLocalhostHost(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.split(":")[0].toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

/**
 * Next.js 16 Proxy entry point providing central default-deny enforcement
 * and cross-origin protection for all /api/* routes before route handlers execute.
 * Per-route handlers still perform HMAC verification and session ownership checks.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (!pathname.startsWith("/api/")) {
    return NextResponse.next();
  }

  if (STATE_CHANGING_METHODS.has(request.method.toUpperCase())) {
    if (!isSameOriginProxyRequest(request)) {
      return NextResponse.json(
        { success: false, error: "Cross-origin request rejected", code: "unauthorized" },
        { status: 403 }
      );
    }
  }

  if (PUBLIC_API_ALLOWLIST.has(pathname)) {
    return NextResponse.next();
  }

  const isProd = process.env.NODE_ENV === "production";
  const devAllowUnauth =
    (process.env.RESEARCH_DEV_ALLOW_UNAUTHENTICATED ?? (isProd ? "false" : "true"))
      .trim()
      .toLowerCase() === "true";

  const hasBearer = Boolean(request.headers.get("authorization")?.startsWith("Bearer "));
  const hasCookie = Boolean(request.cookies.get("resagent_session")?.value);
  const canUseLocalDev =
    !isProd && devAllowUnauth && isLocalhostHost(request.headers.get("host"));

  if (!hasBearer && !hasCookie && !canUseLocalDev) {
    return NextResponse.json(
      { success: false, error: "Authentication required", code: "unauthorized" },
      { status: 401 }
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
