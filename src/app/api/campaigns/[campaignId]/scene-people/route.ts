import { isErrorResponse, requireMember } from "@/lib/campaign-api";
import { scenePeopleView } from "@/lib/dm/scene-people";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Whose faces stand beside the map on the TV (TvPlace.tsx). One answer for
// everyone, whoever opened the screen: only people the story has shown.
// `asOf` is the passage the voice is at, for a TV the story has run ahead of.
export async function GET(request: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  const context = await requireMember(campaignId, request);
  if (isErrorResponse(context)) {
    return context;
  }
  return Response.json(scenePeopleView(context.campaign, new URL(request.url).searchParams.get("asOf")));
}
