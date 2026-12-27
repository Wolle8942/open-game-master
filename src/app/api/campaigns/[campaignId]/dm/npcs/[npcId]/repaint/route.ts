import { isErrorResponse, requireTableAuthority } from "@/lib/campaign-api";
import { imagesAvailable } from "@/lib/capabilities";
import { getNpcById } from "@/lib/db/npcs";
import { repaintKnown } from "@/lib/dm/known-portraits";
import { requestT } from "@/lib/request-locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST paints a known NPC's face again, from what the story has told the
// table and never the GM's notes (src/lib/dm/known-portraits.ts). It answers
// with nothing about them, so whoever runs the table may ask with their
// spoiler shield up. The face stays until the new one takes its place.
export async function POST(request: Request, { params }: { params: Promise<{ campaignId: string; npcId: string }> }) {
  const { campaignId, npcId } = await params;
  const context = await requireTableAuthority(campaignId, request);
  if (isErrorResponse(context)) {
    return context;
  }
  const t = requestT(request);
  const npc = getNpcById(npcId);
  if (!npc || npc.campaignId !== campaignId) {
    return Response.json({ error: t("No such entry.") }, { status: 404 });
  }
  if (!context.campaign.settings.imageGenerationEnabled || !(await imagesAvailable()) || !repaintKnown(context.campaign, npc)) {
    return Response.json({ error: t("Something went wrong.") }, { status: 409 });
  }
  return Response.json({ ok: true }, { status: 202 });
}
