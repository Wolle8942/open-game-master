import { isErrorResponse, requireMember, runsTable, seesStorytellerSecrets, seesGmSide } from "@/lib/campaign-api";
import { readCodex } from "@/lib/codex/codex";
import { mergeSuggestions } from "@/lib/codex/merge";
import { placeMergeSuggestions } from "@/lib/codex/merge-places";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The Codex (notes wave C1): every person and place this seat may read
// about. A player is sent only the people the table knows and the places
// the party reached, never one the GM hid; whoever runs the story is sent
// every entry, each marked.
export async function GET(request: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  const context = await requireMember(campaignId, request);
  if (isErrorResponse(context)) {
    return context;
  }
  const steers = seesGmSide(context);
  const codex = readCodex(context.campaign, { userId: context.user.id, steersStory: steers, storyteller: seesStorytellerSecrets(context) });
  const people = new Set(codex.entries.flatMap((entry) => (entry.kind === "person" ? [entry.id] : [])));
  const places = new Set(codex.entries.flatMap((entry) => (entry.kind === "place" ? [entry.id] : [])));
  return Response.json({
    ...codex,
    curates: steers,
    // Pairs that may be one person or one place, for whoever may merge them; absent for
    // everyone else, and from an older host.
    ...(runsTable(context) ? { mergeSuggestions: mergeSuggestions(campaignId, people, steers), placeMergeSuggestions: placeMergeSuggestions(campaignId, places) } : {}),
  });
}
