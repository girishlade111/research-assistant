import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateRequest,
  attachSessionCookie,
  clearOperatorSessionCookieHeader,
  createOperatorSessionCookieHeader,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { ResearchError } from "@/lib/engine/errors";
import { errorJsonResponse } from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LoginSchema = z.object({
  secret: z.string().min(1).max(512),
});

export async function GET(req: Request) {
  try {
    const access = authenticateRequest(req);
    const res = NextResponse.json({
      success: true,
      authenticated: access.authenticated,
      isLocalDevMode: access.isLocalDevMode,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    enforceRateLimit(req, "auth_login");

    const body = await req.json().catch(() => null);
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError("Access token is required", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const result = createOperatorSessionCookieHeader(parsed.data.secret);
    if (!result.valid || !result.setCookieHeader) {
      throw new ResearchError("Invalid operator credentials", "unauthorized", {
        statusCode: 401,
        retryable: false,
      });
    }

    const res = NextResponse.json({ success: true, authenticated: true });
    res.headers.append("Set-Cookie", result.setCookieHeader);
    return res;
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function DELETE(req: Request) {
  if (!validateSameOrigin(req)) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }
  const res = NextResponse.json({ success: true, authenticated: false });
  res.headers.append("Set-Cookie", clearOperatorSessionCookieHeader());
  return res;
}
