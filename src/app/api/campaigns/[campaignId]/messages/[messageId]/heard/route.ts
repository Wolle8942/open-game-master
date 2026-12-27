import { z } from "zod";
import { isErrorResponse, requireMember } from "@/lib/campaign-api";
import { getCampaignMessage } from "@/lib/db/messages";
import { noteHeard } from "@/lib/dm/narration-heard";
import { publishEphemeral } from "@/lib/events";
import { requestT } from "@/lib/request-locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ state: z.enum(["playing", "done"]) });

// A screen reads a passage aloud, or is through with it. Passed on to the
// table's other screens, a TV without sound among them, so a fight's end
// shows on all of them once the passage telling it has been heard
// (outcome-hold-logic.ts).
export async function POST(request: Request, { params }: { params: Promise<{ campaignId: string; messageId: string }> }) {
  const { campaignId, messageId } = await params;
  const context = await requireMember(campaignId, request);
  if (isErrorResponse(context)) return context;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  const message = parsed.success ? getCampaignMessage(messageId) : null;
  if (!parsed.success || message?.campaignId !== campaignId || message.authorType !== "dm") {
    return Response.json({ error: requestT(request)("Message not found.") }, { status: 404 });
  }
  noteHeard(campaignId, messageId, parsed.data.state);
  publishEphemeral(campaignId, "narration_heard", { messageId, state: parsed.data.state });
  return Response.json({ ok: true });
}
