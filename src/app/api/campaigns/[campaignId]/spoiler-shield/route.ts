import { z } from "zod";
import { isErrorResponse, requireTableAuthority } from "@/lib/campaign-api";
import { setSpoilerProtection } from "@/lib/db/campaigns";
import { publishEphemeral, publishPersisted } from "@/lib/events";
import { requestT } from "@/lib/request-locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ on: z.boolean() });

// Raises or lifts the caller's own spoiler shield (src/lib/dm/viewer.ts
// shieldCaps). Kept with their membership, so it holds on every screen they
// are signed in on, the TV included, and touches nobody else's.
export async function PUT(request: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  const context = await requireTableAuthority(campaignId, request);
  if (isErrorResponse(context)) return context;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: requestT(request)("Say whether spoiler protection should be on.") }, { status: 400 });
  }
  const gameSettings = setSpoilerProtection(context.campaign, context.user.id, parsed.data.on);
  if (gameSettings) publishPersisted(campaignId, "campaign_updated", { gameSettings });
  publishEphemeral(campaignId, "spoiler_shield_changed", { userId: context.user.id });
  return Response.json({ on: parsed.data.on });
}
