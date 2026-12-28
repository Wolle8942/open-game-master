import { z } from "zod";
import { isErrorResponse, requireMember } from "@/lib/campaign-api";
import { ADDON_ID } from "@/lib/addons/manifest";
import { MAX_VOICES, SOUND_FILE } from "@/lib/addons/board-bridge";
import { announceVoices, isVoicingScreen } from "@/lib/dm/board-voices";
import { publishEphemeral } from "@/lib/events";
import { requestT } from "@/lib/request-locale";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const screen = z.string().min(1).max(64);
const bodySchema = z.union([
  z.object({ screen, moments: z.array(z.string().min(1).max(80)).max(MAX_VOICES) }),
  z.object({ levelUp: z.enum(["party", "blades", "vines", "stars"]) }),
  z.object({ screen, addonId: z.string().max(64).regex(ADDON_ID), file: z.string().regex(SOUND_FILE) }),
]);

// The TV's board view and its sounds (src/lib/dm/board-voices.ts): which
// moments it has one for, said again and again while it shows, and each
// sound as it falls due, for the screens that play the table's audio.
export async function POST(request: Request, { params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  const context = await requireMember(campaignId, request);
  if (isErrorResponse(context)) return context;
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: requestT(request)("Invalid choice.") }, { status: 400 });
  }
  const body = parsed.data;
  if ("levelUp" in body) {
    // The TV's level-up scene has begun (TvLevelUp.tsx).
    publishEphemeral(campaignId, "ambience_sting", { cue: "", levelUp: body.levelUp, at: Date.now() });
  } else if ("moments" in body) {
    announceVoices(campaignId, body.screen, body.moments);
  } else if (isVoicingScreen(campaignId, body.screen)) {
    publishEphemeral(campaignId, "board_sound", { addonId: body.addonId, file: body.file, at: Date.now() });
  }
  return Response.json({ ok: true });
}
