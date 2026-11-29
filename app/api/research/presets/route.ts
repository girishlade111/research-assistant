import { NextResponse } from "next/server";
import {
  CITATION_FORMAT_STYLES,
  RESEARCH_PRESETS,
  RESEARCH_PRESET_IDS,
  RESEARCH_REPORT_FORMATS,
} from "@/lib/core/research";
import { authenticateRequest, attachSessionCookie } from "@/lib/engine/security/access";
import { errorJsonResponse } from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const access = authenticateRequest(req);
    const response = NextResponse.json({
      success: true,
      presetIds: RESEARCH_PRESET_IDS,
      presets: RESEARCH_PRESETS,
      reportFormats: RESEARCH_REPORT_FORMATS,
      citationStyles: CITATION_FORMAT_STYLES,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
