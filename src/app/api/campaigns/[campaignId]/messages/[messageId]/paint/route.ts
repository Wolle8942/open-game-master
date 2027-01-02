import { z } from "zod";
import { isErrorResponse, requireMember } from "@/lib/campaign-api";
import { paintMoment } from "@/lib/dm/scene-picture";
import { requestT } from "@/lib/request-locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const paramsSchema = z.object({ campaignId: z.string().min(1).max(80), messageId: z.string().min(1).max(80) });

// "Paint this moment": a picture of one narration, asked for by anybody at
// the table. It comes like every other picture, with image_ready; the answer
// here only says that it is on its way, or why it is not.
export async function POST(request: Request, { params }: { params: Promise<{ campaignId: string; messageId: string }> }) {
  const t = requestT(request);
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) {
    return Response.json({ error: t("That passage is no longer there.") }, { status: 400 });
  }
  const context = await requireMember(parsed.data.campaignId, request);
  if (isErrorResponse(context)) {
    return context;
  }
  const result = await paintMoment(context.campaign, parsed.data.messageId);
  if ("error" in result) {
    return Response.json({ error: t(result.error) }, { status: result.status });
  }
  return Response.json({ ok: true }, { status: 202 });
}
