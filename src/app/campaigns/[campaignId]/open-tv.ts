import { navigateTo } from "@/lib/navigation";
import { shellHost } from "@/lib/shell-host";

// The TV view (table/page.tsx): a second window on the desktop app's other
// display, a new tab in a browser (dragged to the TV, or cast), and on a
// phone the view itself, for a phone mirrored to the screen.
export async function openTv(campaignId: string) {
  const path = `/campaigns/${campaignId}/table`;
  const shell = shellHost();
  if (shell?.openTableScreen && (await shell.openTableScreen(campaignId).catch(() => false))) {
    return;
  }
  if (shell?.navigation) {
    navigateTo(path);
    return;
  }
  window.open(path, "_blank", "noopener");
}
