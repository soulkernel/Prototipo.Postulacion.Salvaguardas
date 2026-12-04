"use server";
import { z } from "zod";
import { getViewer } from "@/lib/data";
import type { SgasDocument } from "@/lib/sgas-experience";
const requestSchema = z.object({
  id: z.uuid(),
  revision: z.number().int().nonnegative().safe(),
  locale: z.enum(["es", "en"]),
});
const documentSchema = z.object({
  id: z.uuid(),
  kind: z.literal("sgas_experience"),
  file_name: z.string(),
  created_at: z.string(),
  generation_source: z.unknown(),
  generated_locale: z.enum(["es", "en"]),
});
export async function finalizeSgasExperience(
  id: string,
  revision: number,
  locale: "es" | "en",
): Promise<{ document: SgasDocument } | { error: string; reference?: string }> {
  const body = requestSchema.safeParse({ id, revision, locale });
  if (!body.success) return { error: "GLF_INVALID_SGAS" };
  const reference = crypto.randomUUID();
  try {
    const viewer = await getViewer();
    if (!viewer) return { error: "GLF_SGAS_SESSION", reference };
    if (viewer.profile.role !== "applicant") return { error: "GLF_SGAS_FORBIDDEN", reference };
    const { db } = viewer;
    const { data, error } = await db.functions.invoke("sgas-experience", {
      body: body.data,
      headers: { "x-request-id": reference },
    });
    if (error) {
      let code = "GLF_SGAS_GENERATION_FAILED";
      if (error.context instanceof Response) {
        if (error.context.status === 401) code = "GLF_SGAS_SESSION";
        if (error.context.status === 403) code = "GLF_SGAS_FORBIDDEN";
        try {
          const result = await error.context.json();
          if (error.context.status !== 401 && error.context.status !== 403 && typeof result.error === "string")
            code =
              result.error.match(/^GLF_[A-Z_]+(?::[a-z0-9_]+)?$/)?.[0] || code;
        } catch {
          /* Preserve retryable generic message. */
        }
      }
      console.error("sgas_attachment_failed", { reference, code, status: error.context instanceof Response ? error.context.status : null });
      return { error: code, reference };
    }
    const parsed = documentSchema.safeParse(data);
    return parsed.success
      ? { document: parsed.data }
      : { error: "GLF_SGAS_UNCONFIRMED", reference };
  } catch (error) {
    console.error("sgas_attachment_failed", { reference, code: "GLF_SGAS_CONNECTION", type: error instanceof Error ? error.name : "unknown" });
    return { error: "GLF_SGAS_CONNECTION", reference };
  }
}
