import { isErrorResponse, requireMember } from "@/lib/campaign-api";
import { listSheets } from "@/lib/db/sheets";
import { serveGeneratedFile } from "@/lib/serve-file";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A hero's full figure for the TV's level-up (TvLevelUp.tsx): a cut-out
// picture the host lays under public/generated/figures, named by the hero's
// id at this table or by that of the character it was made from, so it
// follows them to the next table. Most heroes have none, and the scene shows
// their portrait then.
export async function GET(request: Request, { params }: { params: Promise<{ campaignId: string; characterId: string }> }) {
  const { campaignId, characterId } = await params;
  const context = await requireMember(campaignId, request);
  if (isErrorResponse(context)) return context;
  const sheet = listSheets(campaignId).find((each) => each.id === characterId);
  for (const id of [sheet?.id, sheet?.libraryCharacterId]) {
    if (!id) continue;
    const answer = await serveGeneratedFile("generated", ["figures", `${id}.webp`], request);
    if (answer.status !== 404) return answer;
  }
  return new Response(null, { status: 404 });
}
