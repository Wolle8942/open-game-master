import { z } from "zod";
import { isErrorResponse, requireTableAuthority, seesStorytellerSecrets, steersStory, type MemberContext } from "@/lib/campaign-api";
import { readCodex } from "@/lib/codex/codex";
import { mergePeople } from "@/lib/codex/merge";
import { dismissMerge, getNpcById } from "@/lib/db/npcs";
import { pairKey } from "@/lib/dm/entity-review-logic";
import { publishEphemeral } from "@/lib/events";
import { requestT } from "@/lib/request-locale";
import { recordsChanged } from "@/lib/workshop/record-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const id = z.string().min(1).max(64);
const bodySchema = z.discriminatedUnion("action", [
  // The entry whose name stays, the one folded into it, and whose portrait
  // stays where both have one.
  z.object({ action: z.literal("merge"), keepId: id, mergeId: id, picture: z.enum(["keep", "merge"]).default("keep") }),
  z.object({ action: z.literal("dismiss"), keepId: id, mergeId: id }),
]);

// The people this seat's own Codex lists: nobody else may be named here, so
// an answer never tells a seat behind its spoiler shield of somebody the
// party has not met.
function listedPeople(context: MemberContext): Set<string> {
  const { entries } = readCodex(context.campaign, { userId: context.user.id, steersStory: steersStory(context), storyteller: seesStorytellerSecrets(context) });
  return new Set(entries.flatMap((entry) => (entry.kind === "person" ? [entry.id] : [])));
}

// Two Codex entries that are one person, or a suggested pair that is not.
// Whoever runs the table settles it, their spoiler shield up or down: it
// shows them nothing their Codex does not.
export async function POST(request: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  const context = await requireTableAuthority(campaignId, request);
  if (isErrorResponse(context)) {
    return context;
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return Response.json({ error: requestT(request)("The two could not be merged, and nothing was changed. Try again.") }, { status: 400 });
  }
  const body = parsed.data;
  const listed = listedPeople(context);
  const [keep, gone] = [getNpcById(body.keepId), getNpcById(body.mergeId)];
  if (!keep || !gone || !listed.has(keep.id) || !listed.has(gone.id)) {
    return Response.json({ error: requestT(request)("No such entry.") }, { status: 404 });
  }
  if (body.action === "dismiss") {
    dismissMerge(campaignId, pairKey(keep.name, gone.name));
    publishEphemeral(campaignId, "codex_updated", {});
    return Response.json({ ok: true });
  }
  const result = mergePeople({ campaignId, keepId: keep.id, mergeId: gone.id, picture: body.picture, userId: context.user.id });
  if ("error" in result) {
    return Response.json({ error: result.error }, { status: 409 });
  }
  recordsChanged(campaignId, "npc", "world");
  return Response.json(result);
}
