import { NextResponse } from "next/server";
import { PromptCategorySchema, PromptTemplateCreateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { getPromptRepository } from "@/lib/engine/prompts/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const rawCat = url.searchParams.get("category");
    const catParsed = rawCat ? PromptCategorySchema.safeParse(rawCat) : null;

    const repo = getPromptRepository();
    const prompts = repo.listPrompts(actor, {
      category: catParsed?.success ? catParsed.data : undefined,
      search: url.searchParams.get("search") || undefined,
      favoritesOnly: url.searchParams.get("favorites") === "1",
    });

    const res = NextResponse.json({ success: true, prompts });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = PromptTemplateCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid prompt payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const repo = getPromptRepository();
    const prompt = repo.createPrompt(actor, parsed.data);
    const res = NextResponse.json({ success: true, prompt }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
