import { z } from "zod";
import { isErrorResponse, requireMember } from "@/lib/campaign-api";
import { getCampaignMessage } from "@/lib/db/messages";
import { followsReader } from "@/lib/dm/narration-speaker";
import { publishEphemeral } from "@/lib/events";
import { requestT } from "@/lib/request-locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({
  screen: z.string().min(1).max(64),
  state: z.enum(["begins", "speaking", "ends"]),
  // Whose voice it is, "" for the narrator's.
  id: z.string().max(64),
});

// The screen that reads a passage aloud says whose voice it has come to, so
// the TV can hold up that face (useSpeakingFace.ts). The screen knows: it
// has the cues (src/lib/tts-cues-logic.ts) and where its player stands.
export async function POST(request: Request, { params }: { params: Promise<{ campaignId: string; messageId: string }> }) {
  const { campaignId, messageId } = await params;
  const context = await requireMember(campaignId, request);
  if (isErrorResponse(context)) return context;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  const message = parsed.success ? getCampaignMessage(messageId) : null;
  if (!parsed.success || message?.campaignId !== campaignId || message.authorType !== "dm") {
    return Response.json({ error: requestT(request)("Message not found.") }, { status: 404 });
  }
  if (followsReader(campaignId, messageId, parsed.data)) {
    publishEphemeral(campaignId, "narration_speaker", { messageId, id: parsed.data.state === "ends" ? "" : parsed.data.id });
  }
  return Response.json({ ok: true });
}
