import { isErrorResponse, requireStoryAuthority } from "@/lib/campaign-api";
import { matchQuestsToStory, questsFollowStory } from "@/lib/dm/quest-check";
import { requestT } from "@/lib/request-locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The quest log read against the whole story so far (quest-check.ts
// matchQuestsToStory). Answered with counts and never titles: whoever asks
// may stand behind their spoiler shield, and a quest taken off the party's
// log is one they were not meant to know.
export async function POST(request: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  const context = await requireStoryAuthority(campaignId, request);
  if (isErrorResponse(context)) {
    return context;
  }
  const t = requestT(request);
  if (!questsFollowStory(context.campaign)) {
    return Response.json({ error: t("The Game Master keeps this quest log by hand.") }, { status: 409 });
  }
  const changes = await matchQuestsToStory(context.campaign);
  if (!changes.read) {
    return Response.json({ error: t("The storyteller could not read the quests just now. Nothing was changed.") }, { status: 502 });
  }
  return Response.json({
    changed: changes.ticked.length + changes.lost.length + changes.added.length + changes.reworded.length + changes.withdrawn.length + changes.finished.length > 0,
    finished: changes.finished.length,
    lost: changes.lost.length,
    added: changes.added.length,
    reworded: changes.reworded.length,
    withdrawn: changes.withdrawn.length,
  });
}
