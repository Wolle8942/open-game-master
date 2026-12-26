import { isShielded, isTableScreen, tableScreenCaps } from "@/lib/dm/viewer";
import { capsFor, isErrorResponse, requireMember } from "@/lib/campaign-api";
import { buildPlayerMapView } from "@/lib/battlemap/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The caller's fogged projection of the active battle map. Per-character
// fog of war means this is always self-scoped and server-filtered; the
// shared stream carries only the contentless battle_map_updated ping.
//
// `?table=1` is the TV's (table/page.tsx): the table's view whoever's seat
// opened it. A GM's TV shows what the party's heroes see together, never
// the board behind the fog (view.ts `table`, viewer.ts tableScreenCaps).
export async function GET(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
) {
  const { campaignId } = await params;
  const context = await requireMember(campaignId);
  if (isErrorResponse(context)) {
    return context;
  }
  const table = isTableScreen(request);
  const caps = table ? tableScreenCaps(context.campaign.gameSettings.dmMode) : capsFor(context);
  return Response.json({
    view: buildPlayerMapView(campaignId, context.user.id, {
      fullVision: caps.fullMap,
      enemyNumbers: caps.enemyNumbers,
      table,
      partySight: isShielded(caps),
    }),
  });
}
