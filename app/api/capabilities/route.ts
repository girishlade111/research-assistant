import { NextResponse } from "next/server";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { evaluatePlatformCapabilities } from "@/lib/engine/capabilities";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const evaluation = await evaluatePlatformCapabilities();
    const res = NextResponse.json({
      success: true,
      ...evaluation.registry,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
