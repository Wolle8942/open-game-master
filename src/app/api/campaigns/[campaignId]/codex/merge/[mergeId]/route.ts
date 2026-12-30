import { isErrorResponse, requireTableAuthority } from "@/lib/campaign-api";
import { undoMerge } from "@/lib/codex/merge";
import { recordsChanged } from "@/lib/workshop/record-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Undo a merge: two people or two places again, each with what was theirs, and what play
// changed since left as it is.
export async function DELETE(request: Request, { params }: { params: Promise<{ campaignId: string; mergeId: string }> }) {
  const { campaignId, mergeId } = await params;
  const context = await requireTableAuthority(campaignId, request);
  if (isErrorResponse(context)) {
    return context;
  }
  const result = undoMerge(campaignId, mergeId);
  if ("error" in result) {
    return Response.json({ error: result.error }, { status: 409 });
  }
  recordsChanged(campaignId, "npc", "location", "world");
  return Response.json({ undone: result });
}
