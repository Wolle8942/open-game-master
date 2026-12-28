// The end of a fight waits for the story to tell it.
//
// The server settles the last blow at once: the foe falls, the fight closes,
// experience and the summary card go out, the music stops. All of it reached
// the table before the narrator had said a word about it, so the screen gave
// the ending away. This holds those events back on each screen from the
// moment the fight is decided until the passage that tells it has been read:
// to the end of its audio where the table has a voice, else until its text
// lands. Where there is a voice the passage's words wait with the rest, or a
// glance at the transcript would run ahead of the narrator. What the server
// knows does not change, only when a screen shows it.
//
// Nothing a player does on the board ends it: the last blow falls on their
// own turn, and End turn is what they press next. It must never strand a
// table either, so every wait has a limit, and a fight that goes on or a
// halted turn ends it.
//
// An addon's view of the board goes away with the fight, so its last figure
// was gone before it could fall. Where one is on screen the ending comes in
// two steps: first the falls that were kept, then, a moment later, the rest.
//
// Pure: timers and the clock's units come from outside, so
// scripts/test-outcome-hold.mjs can walk it.

import { isHaltedTurnNotice } from "@/lib/campaign-types";
import type { DmMode } from "@/lib/dm/viewer";

// Nobody is narrating as the fight ends: how long until it shows anyway.
export const NARRATOR_GRACE_MS = 8_000;
// The narrator is at work: the longest a passage is waited for.
export const PASSAGE_MAX_MS = 300_000;
// The passage landed: how long until the server says it is being voiced.
export const VOICE_ASKED_MS = 4_000;
// It is being voiced: how long until there is something to hear.
export const VOICE_READY_MS = 90_000;
// There is something to hear: how long until a screen says it plays it.
export const LISTENER_MS = 10_000;
// The last foe falls on a view of the board: how long until the board goes.
export const FALL_MS = 2_600;

// The longest a passage is listened to: slow speech, and time for the
// passages queued ahead of it.
export function listenMaxMs(length: number): number {
  return 180_000 + length * 150;
}

// The events that give the ending away, or follow from it.
const TELLING: ReadonlySet<string> = new Set([
  "encounter_updated",
  "encounter_summary",
  "floor_changed",
  "battle_map_updated",
  "fx",
  "ambience_changed",
  "ambience_sting",
  "title_card",
  "sheet_updated",
  "sheet_deleted",
  "sheet_audit",
  "level_up_available",
  "character_event",
  "turn_changed",
  "item_proposal_added",
  "party_updated",
  "coins",
  "quests_updated",
  "cast_updated",
  "location_updated",
  "location_map_ready",
  "chapter_closed",
]);

type FightLike = {
  status: string;
  enemies: ReadonlyArray<{ id: string; status: string; knockedOut?: boolean }>;
  order?: ReadonlyArray<{ kind: string; id: string }>;
  sides?: Record<string, string>;
};

// Whether anybody still fights the party, as this screen sees the fight: a
// creature the party turned does not, a character who turned on it does.
export function foesStand(fight: FightLike | null | undefined): boolean {
  if (!fight || fight.status !== "active") {
    return false;
  }
  return (
    fight.enemies.some((enemy) => enemy.status === "alive" && !enemy.knockedOut && fight.sides?.[enemy.id] !== "party") ||
    (fight.order ?? []).some((entry) => entry.kind === "pc" && fight.sides?.[entry.id] === "foe")
  );
}

// How far a passage's voice has got on its way to the table.
export type Voice = "none" | "coming" | "ready" | "heard" | "over";
type Passage = { length: number; voice: Voice; here: boolean };
// A passage as a snapshot carries it.
export type ToldPassage = { id: string; seq: number; turnId: string | null; length: number; voice: Voice };
// `told`: the ending was told, or waited for in vain. False where the wait
// ended because the fight goes on after all, and what was kept is one more
// blow of it (beat-hold-logic.ts).
type Run = (told: boolean) => void;
type Held = { seq: number | null; type: string; messageId?: string; fall?: boolean; run: Run };

// Whether the AI tells how a fight ends: at its own table, and at one a
// person steers. A GM who narrates has the last word there without it.
export const aiTellsTheEnd = (mode: DmMode | undefined) => mode === "ai" || mode === "steered";

// How far a snapshot's passage has got: what a screen reported of it, else
// whether its audio is on disk. One with neither is most likely being voiced.
export function snapshotVoice(heard: "playing" | "done" | undefined, audio: boolean): Voice {
  if (heard) {
    return heard === "done" ? "over" : "heard";
  }
  return audio ? "ready" : "coming";
}

export type OutcomeTable = {
  // An AI narrates and the table plays for real: where a person runs the
  // fight, they end it when they mean to.
  narrated: boolean;
  voiced: boolean;
};

export type OutcomeHoldDeps = {
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  // Tells the other screens this one plays a passage, or is done with it.
  report: (messageId: string, state: "playing" | "done") => void;
  // Whether this screen shows the fight on an addon's view (AddonBoardView.tsx).
  boardViewed?: () => boolean;
  // The ending is about to show.
  onTold?: () => void;
};

// The narrator's turn is under way: it owes the table a passage yet. A turn
// parked on dice is, and goes on once they land.
export const BUSY: ReadonlySet<string> = new Set(["thinking", "rolling", "narrating", "awaiting_rolls"]);

// The narrator's words, kept back only where a voice will say them.
export const WORDS: ReadonlySet<string> = new Set(["dm_delta", "dm_draft_reset", "dm_draft_seq"]);
// The voice's own events: they start the reading the hold waits for.
export const VOICE: ReadonlySet<string> = new Set(["tts_stream", "tts_ready", "media_status", "narration_heard"]);
export const STAGES: readonly Voice[] = ["none", "coming", "ready", "heard", "over"];

// The message an event is about.
export const messageOf = (payload: Record<string, unknown>) =>
  String((payload.message as { id?: string } | undefined)?.id ?? payload.messageId ?? "");

export function createOutcomeHold({ setTimer, clearTimer, report, boardViewed = () => false, onTold = () => undefined }: OutcomeHoldDeps) {
  let table: OutcomeTable = { narrated: false, voiced: false };
  let holding = false;
  let queue: Held[] = [];
  let standing = false;
  let busy = false;
  let paused = false;
  // The newest numbered event read, where the hold began, and how far the
  // snapshot waiting in the queue already goes.
  let lastSeq = 0;
  let beganAt = 0;
  let snapshotAt = 0;
  // The passages of the narrator's latest turn that are not yet heard out: a
  // turn can land several, a person's own line beside the narration.
  const passages = new Map<string, Passage>();
  // Whether one landed since the hold began, and whether the turn that
  // landed it is done: then the ending is told, and what the narrator does
  // next is another matter.
  let landed = false;
  let told = false;
  // The ending is told and its last fall is being shown.
  let falling = false;
  let timer: unknown = null;

  const stopTimer = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };

  const release = (ended: boolean) => {
    if (!holding) {
      return;
    }
    if (ended && !falling) {
      onTold();
    }
    holding = false;
    landed = false;
    told = false;
    falling = false;
    snapshotAt = 0;
    stopTimer();
    const due = queue;
    queue = [];
    for (const entry of due) {
      // The last blow's flash has no board left to land on.
      if (!ended || entry.type !== "fx") {
        try {
          entry.run(ended);
        } catch {
          // One that cannot be applied does not take the rest with it.
        }
      }
    }
  };

  // The ending may show. With a view of the board on screen the kept falls go
  // first and the rest a moment after; a break does not hold them up.
  const finish = () => {
    const falls = boardViewed() ? queue.filter((entry) => entry.fall) : [];
    if (!falls.length) {
      release(true);
      return;
    }
    onTold();
    falling = true;
    queue = queue.filter((entry) => !entry.fall);
    for (const entry of falls) {
      try {
        entry.run(true);
      } catch {
        // A fall that cannot be shown does not keep the ending.
      }
    }
    timer = setTimer(() => {
      timer = null;
      release(true);
    }, FALL_MS);
  };

  // The wait the hold is in now, with its limit.
  const wait = () => {
    if (falling) {
      return;
    }
    stopTimer();
    if (!holding || paused) {
      return;
    }
    let ms = busy ? PASSAGE_MAX_MS : NARRATOR_GRACE_MS;
    if (told) {
      const waits = [...passages.values()].filter((passage) => passage.voice !== "over");
      if (!table.voiced || !waits.length) {
        finish();
        return;
      }
      ms = Math.max(
        ...waits.map((passage) =>
          passage.voice === "heard" ? listenMaxMs(passage.length) : passage.voice === "ready" ? LISTENER_MS : passage.voice === "coming" ? VOICE_READY_MS : VOICE_ASKED_MS,
        ),
      );
    }
    timer = setTimer(() => {
      timer = null;
      finish();
    }, ms);
  };

  const begin = () => {
    if (holding || !table.narrated) {
      return;
    }
    holding = true;
    beganAt = lastSeq;
    // An ending settled as its turn closed, just after its passage landed, is
    // told by that one.
    told = !busy && table.voiced && [...passages.values()].some((passage) => passage.voice !== "over");
    for (const [id, passage] of passages) {
      if (passage.here) {
        report(id, "playing");
      }
    }
    wait();
  };

  // The voice only moves forward: the finished file (tts_ready) arrives while
  // its live stream is already being heard.
  const voiceAt = (messageId: string, voice: Voice) => {
    const passage = passages.get(messageId);
    if (passage && STAGES.indexOf(voice) > STAGES.indexOf(passage.voice)) {
      passage.voice = voice;
      if (told) {
        wait();
      }
    }
  };

  // What a snapshot says of the passages, for a screen that missed the events
  // that told them: the first turn told since the hold began is the ending.
  const catchUp = (read_: readonly ToldPassage[], nowBusy: boolean): boolean => {
    let news = false;
    if (!told) {
      const since = read_.filter((each) => each.seq > beganAt);
      const ending = since.filter((each) => each.turnId === since[0].turnId);
      if (ending.length) {
        const kept = new Map(passages);
        passages.clear();
        for (const each of ending) {
          passages.set(each.id, kept.get(each.id) ?? { length: each.length, voice: "none", here: false });
        }
        news = true;
        landed = true;
        told = !nowBusy || ending.length < since.length;
      }
    }
    for (const each of read_) {
      const passage = passages.get(each.id);
      // This screen's own player knows better.
      if (passage && !passage.here && STAGES.indexOf(each.voice) > STAGES.indexOf(passage.voice)) {
        passage.voice = each.voice;
        news = true;
      }
    }
    return news;
  };

  const setBusy = (next: boolean) => {
    if (busy === next) {
      return;
    }
    busy = next;
    if (landed && !next) {
      // The turn that told the ending is done.
      told = true;
    } else if (next && !landed) {
      // A new turn: what the last one landed is not the passage waited for,
      // though it may still be being read.
      passages.clear();
      told = false;
    }
    if (holding) {
      wait();
    }
  };

  // What an event says about the wait itself.
  const read = (type: string, payload: Record<string, unknown>) => {
    switch (type) {
      case "dm_status":
        setBusy(BUSY.has(String(payload.state)));
        return;
      case "dm_delta":
        setBusy(true);
        return;
      case "message_added": {
        const message = payload.message as { id: string; authorType: string; content?: string; dmTurnId?: string | null } | undefined;
        if (message && isHaltedTurnNotice(message as Parameters<typeof isHaltedTurnNotice>[0])) {
          busy = false;
          release(true);
        } else if (message?.authorType === "dm") {
          // One a snapshot already brought keeps what is known of its voice.
          if (!told && !passages.has(message.id)) {
            passages.set(message.id, { length: message.content?.length ?? 0, voice: "none", here: false });
            landed = holding;
            // A passage of no turn (a scene carried on) has no close to wait for.
            told = holding && (!busy || !table.voiced);
            wait();
          }
        } else if (payload.fightOver === true) {
          begin();
        }
        return;
      }
      case "campaign_updated": {
        // Reading aloud switched on or off since the page loaded.
        const voiced = (payload.gameSettings as { ttsEnabled?: boolean } | undefined)?.ttsEnabled;
        if (voiced !== undefined && voiced !== table.voiced) {
          table = { ...table, voiced };
          if (holding) wait();
        }
        return;
      }
      case "media_status":
        if (payload.kind === "tts") {
          voiceAt(String(payload.targetId ?? ""), payload.state === "failed" || payload.state === "skipped" ? "over" : "coming");
        }
        return;
      case "tts_stream":
      case "tts_ready":
        voiceAt(String(payload.messageId ?? ""), payload.heard === true ? "over" : "ready");
        return;
      case "narration_heard":
        // A screen that plays it itself goes by its own ears.
        if (!passages.get(String(payload.messageId ?? ""))?.here) {
          voiceAt(String(payload.messageId ?? ""), payload.state === "done" ? "over" : "heard");
        }
        return;
      case "table_paused":
      case "table_resumed":
        paused = type === "table_paused";
        wait();
        return;
      case "encounter_updated": {
        const fight = (payload.encounter as FightLike | null | undefined) ?? null;
        if (foesStand(fight)) {
          standing = true;
          release(false);
        } else {
          const decided = standing;
          standing = false;
          if (payload.calledOff === true) {
            release(true);
          } else if (decided) {
            begin();
          }
        }
        return;
      }
      case "floor_changed": {
        // The initiative moved on: somebody this screen cannot see still
        // fights, so there is no ending to keep.
        const floor = payload.floor as { mode?: string; next?: { mode?: string } } | undefined;
        if (floor?.mode === "initiative" || (floor?.mode === "hold" && floor.next?.mode === "initiative")) {
          release(false);
        }
        return;
      }
    }
  };

  const tells = (type: string, payload: Record<string, unknown>) =>
    TELLING.has(type) ||
    (table.voiced && WORDS.has(type)) ||
    // What changes a line that is itself kept (its translation).
    (!VOICE.has(type) && queue.some((entry) => entry.messageId !== undefined && entry.messageId === messageOf(payload))) ||
    // The engine's own lines ("The fight is over") and the narrator's, not
    // what people say.
    (type === "message_added" && (!table.voiced ? ["system"] : ["system", "dm"]).includes((payload.message as { authorType?: string } | undefined)?.authorType ?? ""));

  return {
    // Hands an event over: runs it now, or keeps it for the end of the wait.
    offer(type: string, seq: number | null, payload: Record<string, unknown>, run: Run) {
      if (seq !== null) {
        lastSeq = Math.max(lastSeq, seq);
      }
      read(type, payload);
      if (holding && tells(type, payload)) {
        if (seq !== null && seq <= snapshotAt) {
          // Replayed behind the snapshot that waits: it holds this already.
          return;
        }
        queue.push({ seq, type, ...(type === "message_added" ? { messageId: messageOf(payload) } : {}), ...(type === "fx" ? { fall: payload.kind === "death" } : {}), run });
      } else {
        run(false);
      }
    },
    // The same for a view this seat fetched. The answer can overtake the
    // event that says why it changed, so it may be what begins the wait.
    offerFight(fight: FightLike | null, run: Run) {
      if (foesStand(fight)) {
        standing = true;
      } else if (standing) {
        standing = false;
        begin();
      }
      if (holding) {
        queue.push({ seq: null, type: "fight", run });
      } else {
        run(false);
      }
    },
    offerBoard(up: boolean, run: Run) {
      if (!up && standing) {
        standing = false;
        begin();
      }
      if (holding) {
        queue.push({ seq: null, type: "board", run });
      } else {
        run(false);
      }
    },
    // A snapshot is the whole table as it stands: nothing is left to keep but
    // what happened after it was taken. One read while an ending is held (the
    // stream dropped and came back) waits with it, unless a fight is on.
    offerSnapshot(next: OutcomeTable & { fight: FightLike | null; dmStatus: string; lastSeq: number; paused: boolean; passages?: readonly ToldPassage[] }, run: Run) {
      // The board is fetched on its own and no snapshot holds it; the same
      // answer is not applied twice (coalesce.ts), so it is not to be lost.
      queue = queue.filter((entry) => entry.type === "board" || (entry.seq !== null && entry.seq > next.lastSeq));
      table = { narrated: next.narrated, voiced: next.voiced };
      paused = next.paused;
      if (holding && next.narrated && !foesStand(next.fight)) {
        queue.unshift({ seq: next.lastSeq, type: "snapshot", run });
        snapshotAt = next.lastSeq;
        const nowBusy = BUSY.has(next.dmStatus);
        const news = catchUp(next.passages ?? [], nowBusy);
        setBusy(nowBusy);
        // A snapshot that says nothing new does not start the limit over.
        if (news) wait();
        return;
      }
      const after = queue;
      queue = [{ seq: null, type: "snapshot", run }, ...after];
      standing = foesStand(next.fight);
      busy = BUSY.has(next.dmStatus);
      lastSeq = Math.max(lastSeq, next.lastSeq);
      if (holding) {
        release(false);
      } else {
        queue = [];
        run(false);
      }
    },
    // This screen's own player took up a passage, or is through with it.
    playing(messageId: string) {
      const passage = passages.get(messageId);
      if (passage) {
        passage.here = true;
        if (holding) {
          report(messageId, "playing");
        }
      }
      voiceAt(messageId, "heard");
    },
    done(messageId: string) {
      const passage = passages.get(messageId);
      if (passage?.here) {
        passage.here = false;
        if (holding) {
          report(messageId, "done");
        }
        voiceAt(messageId, "over");
      }
    },
    release: () => release(true),
    // The page is leaving the table.
    drop() {
      holding = false;
      landed = false;
      told = false;
      falling = false;
      queue = [];
      passages.clear();
      standing = false;
      stopTimer();
    },
    get holding() {
      return holding;
    },
  };
}

export type OutcomeHold = ReturnType<typeof createOutcomeHold>;
