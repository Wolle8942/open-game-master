// The phone's table menu asks for the player's own sheet (HeaderPhoneMenu.tsx).
// The sheet is the Party panel's dialog, and that panel is mounted by the same
// press, so the ask waits here until it is there to take it.
const EVENT = "odm-my-sheet";
let asked = false;

export function askForMySheet(): void {
  asked = true;
  window.dispatchEvent(new Event(EVENT));
}

export function onMySheetAsked(open: () => void): () => void {
  const take = () => {
    if (!asked) return;
    asked = false;
    open();
  };
  // A frame later, so a panel opening for the ask has its first paint.
  const frame = requestAnimationFrame(take);
  window.addEventListener(EVENT, take);
  return () => {
    cancelAnimationFrame(frame);
    window.removeEventListener(EVENT, take);
  };
}
