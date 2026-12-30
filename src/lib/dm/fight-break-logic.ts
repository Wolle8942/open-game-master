import type { Floor } from "@/lib/db/campaigns";

// When the scene goes from a fight to the others of a split party (the pure
// half of fight-break.ts).
//
// A fight kept the scene until it ended, and its initiative owned the floor,
// so a hero who was not in it could do nothing for as long as it ran: a whole
// evening's fight, with the GM asking them what they did. Now the scene goes
// over to them between two turns of the fight, for one reply, and back:
//   - only as a player's turn begins, with nothing of the fight still to be
//     played, told or rolled, so no turn is cut in two;
//   - once a round at most, so whoever fights is never kept waiting for long;
//   - only when a move of theirs waits.
export type FightMoment = {
  floor: Floor["mode"];
  round: number;
  // The last round the scene went over in.
  awayRound: number;
  // Every initiative is in and a hero their own player plays is up.
  playerUp: boolean;
  // Enemies still to act before them, or a pass that is not finished.
  foesOwed: boolean;
  // Somebody on the other side still stands.
  foeStanding: boolean;
  // The hero up has already done something this turn.
  turnBegun: boolean;
  // A move of the fight's own that no reply has answered.
  moveWaits: boolean;
  // A narration waits on dice.
  diceWait: boolean;
};

export function fightTakesBreak(moment: FightMoment): boolean {
  return (
    (moment.floor === "initiative" || moment.floor === "hold") &&
    moment.awayRound < moment.round &&
    moment.playerUp &&
    !moment.foesOwed &&
    moment.foeStanding &&
    !moment.turnBegun &&
    !moment.moveWaits &&
    !moment.diceWait
  );
}
