// What a blow did waits for the story to tell it.
//
// The engine settles an action the moment its dice land: the foe's hit
// points, its fall, the line in the transcript, the blow on the board. The
// narrator tells it some ten seconds later, so the table read the outcome off
// the screen and heard it afterwards. In a fight an AI narrates, this keeps
// each outcome back until the passage that tells it has been read aloud, or,
// at a table without a voice, until its text has landed. The end of a fight
// is kept by outcome-hold-logic.ts, which stands in front of this one.
//
// The narrator's turns are kept apart ("beats"): the next turn is often
// under way while the last one is still being read, and each shows its own
// outcomes when its own passage is over.
//
// Nothing a player needs waits. The dice they throw, whose turn it is, what
// they have spent, the reaction they may take and every walk on the board are
// shown at once; only what an outcome changed is drawn as it was (the masks
// below). And no table is stranded: every wait has a limit, and a turn that
// halts ends it.
//
// Pure: timers and the screen come from outside, so
// scripts/test-beat-hold.mjs can walk it.

import { isHaltedTurnNotice } from "@/lib/campaign-types";
import type { PlayerMapView } from "@/lib/battlemap/view-types";
import type { PublicEncounter } from "@/lib/db/encounter-view";
import type { StoredRoll } from "@/lib/db/rolls";
import type { DmMode } from "@/lib/dm/viewer";
import type { CharacterSheet } from "@/lib/schemas/sheet";
import {
  aiTellsTheEnd,
  BUSY,
  LISTENER_MS,
  messageOf,
  PASSAGE_MAX_MS,
  STAGES,
  VOICE,
  VOICE_ASKED_MS,
  VOICE_READY_MS,
  WORDS,
  type ToldPassage,
  type Voice,
} from "@/app/campaigns/[campaignId]/outcome-hold-logic";

// A figure falls on the board before the board is drawn without it.
export const VITALS_AFTER_FX_MS = 150;

// The longest one passage is listened to, from the moment it is heard. A
// round goes on meanwhile, so this is closer to the voice's pace than the
// limit at a fight's end.
export function beatListenMs(length: number): number {
  return 60_000 + length * 110;
}

// Events that say how an action went.
const OUTCOMES: ReadonlySet<string> = new Set([
  "sheet_audit",
  "sheet_deleted",
  "turn_changed",
  "character_event",
  "level_up_available",
  "ambience_sting",
  "coins",
]);
// Effects that are no outcome: a door opens, a finger points, a torch gutters.
const PLAIN_FX: ReadonlySet<string> = new Set(["door", "ping", "gutter"]);

type Enemy = PublicEncounter["enemies"][number];
type Token = PlayerMapView["tokens"][number];

const ENEMY_VITALS = ["health", "status", "knockedOut", "regenerating", "conditions", "conditionRounds", "conditionNotes", "currentHp", "maxHp", "phase", "form", "broken"] as const satisfies readonly (keyof Enemy)[];
const SHEET_VITALS = ["currentHp", "tempHp", "conditions", "conditionMeta", "exhaustion", "deathSaves", "concentratingOn", "concentrationRounds"] as const satisfies readonly (keyof CharacterSheet)[];
const TOKEN_VITALS = ["down", "side"] as const satisfies readonly (keyof Token)[];
const TOKEN_MAPS = ["tokenHp", "tokenConditions", "tokenHealth", "tokenMounts", "tokenAuras", "tokenElevation"] as const satisfies readonly (keyof PlayerMapView)[];

// `next` with the named fields as `before` had them, an absent one included.
function keep<T extends object>(next: T, before: T, keys: readonly (keyof T)[]): T {
  const kept = { ...next };
  for (const key of keys) {
    if (key in before) kept[key] = before[key];
    else delete kept[key];
  }
  return kept;
}

const isDown = (enemy: Enemy | undefined) => !enemy || enemy.status !== "alive" || enemy.knockedOut === true;

// The fight as it stands, its creatures as they were last told: one that is
// gone stays, one nobody has seen before shows as it is.
export function maskEncounter(next: PublicEncounter, before: PublicEncounter): PublicEncounter {
  const was = new Map(before.enemies.map((enemy) => [enemy.id, enemy]));
  const here = new Set(next.enemies.map((enemy) => enemy.id));
  return keep(
    {
      ...next,
      enemies: [
        ...next.enemies.map((enemy) => {
          const old = was.get(enemy.id);
          return old ? keep(enemy, old, ENEMY_VITALS) : enemy;
        }),
        ...before.enemies.filter((enemy) => !here.has(enemy.id)),
      ],
    },
    before,
    ["sides"],
  );
}

export function maskSheet(next: CharacterSheet, before: CharacterSheet): CharacterSheet {
  const pets = new Map((before.pets ?? []).map((pet) => [pet.name, pet]));
  return {
    ...keep(next, before, SHEET_VITALS),
    pets: (next.pets ?? []).map((pet) => ({ ...pet, hp: pets.get(pet.name)?.hp ?? pet.hp })),
  };
}

// The board as it stands, everyone where they stand now, with the health,
// conditions and spell areas last told. `gone` says whether a creature whose
// figure is missing fell: one that merely walked out of sight is not kept.
export function maskBoard(next: PlayerMapView, before: PlayerMapView, gone: (refId: string) => boolean): PlayerMapView {
  const was = new Map(before.tokens.map((token) => [token.id, token]));
  const here = new Set(next.tokens.map((token) => token.id));
  const fallen = before.tokens.filter((token) => !here.has(token.id) && gone(token.refId));
  const masked = keep(
    {
      ...next,
      tokens: [
        ...next.tokens.map((token) => {
          const old = was.get(token.id);
          return old ? keep(token, old, TOKEN_VITALS) : token;
        }),
        ...fallen,
      ],
      tokenFootprint: { ...next.tokenFootprint, ...entriesOf(before.tokenFootprint, fallen) },
    },
    before,
    ["drops", "spellZones"],
  );
  const known = before.tokens.filter((token) => here.has(token.id) || fallen.includes(token));
  for (const field of TOKEN_MAPS) {
    const fresh = next[field] as Record<string, unknown> | undefined;
    const old = before[field] as Record<string, unknown> | undefined;
    if (!fresh && !old) continue;
    const rest = Object.fromEntries(Object.entries(fresh ?? {}).filter(([id]) => !was.has(id)));
    Object.assign(masked, { [field]: { ...rest, ...entriesOf(old ?? {}, known) } });
  }
  return masked;
}

function entriesOf<T>(record: Record<string, T>, tokens: readonly Token[]): Record<string, T> {
  return Object.fromEntries(tokens.filter((token) => token.id in record).map((token) => [token.id, record[token.id]]));
}

// The dice and what they came to, without what that meant.
export const maskRoll = (roll: StoredRoll): StoredRoll => ({ ...roll, dc: null, success: null });

// The table's state an outcome changes.
type Vitals = { encounter: PublicEncounter | null; board: PlayerMapView | null; sheets: Map<string, CharacterSheet> };
type Payload = Record<string, unknown>;
type Held = { type: string; messageId?: string; run: () => void };
type Passage = { length: number; voice: Voice; here: boolean };
type Beat = {
  id: number;
  startSeq: number;
  // The narrator is still at this turn.
  busy: boolean;
  // Its words wait with its outcomes: it began in a fight, at a table with a
  // voice. One that was already being read on screen goes on being.
  silent: boolean;
  // Waited for too long: what it still does shows as it happens.
  givenUp: boolean;
  // Parked on dice before anything came of it: the words say what they are for.
  asks: boolean;
  passages: Map<string, Passage>;
  queue: Held[];
  rolls: StoredRoll[];
  // The table as this turn left it, once the next one has begun.
  end: Vitals | null;
};

export type BeatSnapshot = {
  narrated: boolean;
  voiced: boolean;
  paused: boolean;
  dmStatus: string;
  lastSeq: number;
  passages: readonly ToldPassage[];
  encounter: PublicEncounter | null;
  sheets: CharacterSheet[];
  rolls: StoredRoll[];
  messages: ReadonlyArray<{ id: string; seq: number; authorType: string }>;
};

export type BeatHoldDeps = {
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (timer: unknown) => void;
  // Whether this seat reads its own view of the fight, not the stream's.
  enemyNumbers: () => boolean;
  show: {
    encounter: (encounter: PublicEncounter | null) => void;
    board: (board: PlayerMapView | null) => void;
    sheets: (sheets: CharacterSheet[]) => void;
    rolls: (rolls: StoredRoll[]) => void;
    status: (state: string) => void;
    // Everything is told, and a snapshot was shown without some of it.
    reload: () => void;
  };
};

export function createBeatHold({ setTimer, clearTimer, enemyNumbers, show }: BeatHoldDeps) {
  let narrated = false;
  let voiced = false;
  let paused = false;
  let status = "idle";
  let lastSeq = 0;
  let count = 0;
  let beats: Beat[] = [];
  let trimmed = false;
  // The table as the server has it, and as it was last told. The second is
  // only read while a beat is open.
  let now: Vitals = { encounter: null, board: null, sheets: new Map() };
  let told: Vitals = now;
  // How far a voice has got that spoke before its passage landed.
  const early = new Map<string, Voice>();
  let timer: unknown = null;
  let timed = "";
  let vitalsTimer: unknown = null;

  const capture = (): Vitals => ({ ...now, sheets: new Map(now.sheets) });
  const last = () => beats[beats.length - 1] as Beat | undefined;
  const fighting = () => now.encounter?.status === "active" && now.encounter.enemies.length > 0;
  // The beat whose outcomes are kept now, if any.
  const open = () => {
    const beat = last();
    return beat && !beat.givenUp && fighting() ? beat : undefined;
  };
  const masking = () => beats.some((beat) => !beat.givenUp) && fighting();
  const run = (entry: Held) => {
    try {
      entry.run();
    } catch {
      // One that cannot be applied does not take the rest with it.
    }
  };

  // Each view as the screen may show it. What was never seen before joins
  // what was told as it is first seen.
  const encounterShown = () => {
    const next = now.encounter;
    if (!next || !masking()) return next;
    if (told.encounter?.id !== next.id) {
      told = { ...told, encounter: next };
      return next;
    }
    const known = new Set(told.encounter.enemies.map((enemy) => enemy.id));
    const fresh = next.enemies.filter((enemy) => !known.has(enemy.id));
    if (fresh.length) told = { ...told, encounter: { ...told.encounter, enemies: [...told.encounter.enemies, ...fresh] } };
    return maskEncounter(next, told.encounter as PublicEncounter);
  };
  const fell = (refId: string) => isDown(now.encounter?.enemies.find((enemy) => enemy.id === refId)) && !now.sheets.has(refId);
  const boardShown = () => {
    const next = now.board;
    if (!next || !masking()) return next;
    if (told.board?.mapId !== next.mapId) {
      told = { ...told, board: next };
      return next;
    }
    const before = told.board;
    const shown = maskBoard(next, before, fell);
    // A figure first seen now is known from here. One out of sight stays
    // known: the news that it fell can come after the board without it.
    const here = new Set(shown.tokens.map((token) => token.id));
    const away = before.tokens.filter((token) => !here.has(token.id));
    const known = { ...shown, tokens: [...shown.tokens, ...away], tokenFootprint: { ...shown.tokenFootprint, ...entriesOf(before.tokenFootprint, away) } };
    for (const field of TOKEN_MAPS) {
      if (before[field]) Object.assign(known, { [field]: { ...shown[field], ...entriesOf(before[field] as Record<string, unknown>, away) } });
    }
    told = { ...told, board: known };
    return shown;
  };
  const sheetShown = (next: CharacterSheet) => {
    if (!masking()) return next;
    const before = told.sheets.get(next.id);
    if (!before) {
      told.sheets.set(next.id, next);
      return next;
    }
    return maskSheet(next, before);
  };

  const showVitals = () => {
    show.sheets([...now.sheets.values()].map(sheetShown));
    show.encounter(encounterShown());
    show.board(boardShown());
  };

  const flushWords = (beat: Beat) => {
    if (beat.asks && beat === beats[0] && beat.queue.every((entry) => WORDS.has(entry.type))) {
      const words = beat.queue;
      beat.queue = [];
      words.forEach(run);
      show.status(status);
    }
    beat.asks = false;
  };

  // Shows what a beat kept. The table then reads as that turn left it.
  const tell = (beat: Beat) => {
    const kept = beat.queue;
    const rolls = beat.rolls;
    beat.queue = [];
    beat.rolls = [];
    told = beat.end ?? capture();
    if (!kept.length && !rolls.length && !fighting()) return;
    kept.forEach(run);
    if (rolls.length) show.rolls(rolls);
    // A passage that lands marks the narrator idle, and may land while the
    // next turn is already under way.
    if (kept.length) show.status(status);
    if (vitalsTimer !== null) clearTimer(vitalsTimer);
    vitalsTimer = null;
    if (kept.some((entry) => entry.type === "fx")) {
      vitalsTimer = setTimer(() => {
        vitalsTimer = null;
        showVitals();
      }, VITALS_AFTER_FX_MS);
    } else {
      showVitals();
    }
  };

  const waitsOn = (beat: Beat) => (voiced ? [...beat.passages.entries()].find(([, passage]) => passage.voice !== "over") : undefined);

  const giveUp = (beat: Beat) => {
    beat.givenUp = true;
    tell(beat);
  };

  // Tells every beat that is done, in order, and times the one that is not.
  const settle = () => {
    while (beats.length && !beats[0].busy && (beats[0].givenUp || !waitsOn(beats[0]))) {
      const beat = beats.shift() as Beat;
      tell(beat);
      if (beats.length) flushWords(beats[0]);
    }
    const beat = beats[0];
    const passage = beat && !beat.busy ? waitsOn(beat) : undefined;
    const key = !beat || paused || beat.givenUp ? "" : passage ? `${beat.id} ${passage[0]} ${passage[1].voice}` : `${beat.id} busy`;
    if (key !== timed) {
      if (timer !== null) clearTimer(timer);
      timer = null;
      timed = key;
      if (key) {
        const ms = !passage ? PASSAGE_MAX_MS : passage[1].voice === "heard" ? beatListenMs(passage[1].length) : passage[1].voice === "ready" ? LISTENER_MS : passage[1].voice === "coming" ? VOICE_READY_MS : VOICE_ASKED_MS;
        timer = setTimer(() => {
          timer = null;
          timed = "";
          if (passage) passage[1].voice = "over";
          else giveUp(beat);
          settle();
        }, ms);
      }
    }
    if (!beats.length && trimmed) {
      trimmed = false;
      show.reload();
    }
  };

  const begin = (busy: boolean): Beat => {
    const before = last();
    if (before) before.end = capture();
    else told = capture();
    const beat: Beat = { id: (count += 1), startSeq: lastSeq, busy, silent: voiced && fighting(), givenUp: false, asks: false, passages: new Map(), queue: [], rolls: [], end: null };
    beats.push(beat);
    return beat;
  };

  const setStatus = (next: string) => {
    status = next;
    const busy = BUSY.has(next);
    const beat = last();
    if (busy && !beat?.busy) {
      if (narrated) begin(true);
    } else if (!busy && beat?.busy) {
      beat.busy = false;
    } else if (busy && beats[0] === beat) {
      // It gets on with it: the limit is for one that does not.
      timed = "again";
    }
    if (next === "awaiting_rolls") {
      const parked = last();
      if (parked) {
        parked.asks = true;
        if (parked === beats[0]) flushWords(parked);
      }
    }
  };

  const passageOf = (messageId: string) => beats.map((beat) => beat.passages.get(messageId)).find(Boolean);
  const voiceAt = (messageId: string, voice: Voice) => {
    const passage = passageOf(messageId);
    if (passage) {
      if (STAGES.indexOf(voice) > STAGES.indexOf(passage.voice)) passage.voice = voice;
    } else if (messageId && beats.length) {
      early.set(messageId, voice);
    }
  };
  const land = (messageId: string, length: number) => {
    if (passageOf(messageId)) return;
    // A passage of no turn (a scene carried on) is a beat of its own.
    const beat = last() ?? begin(false);
    beat.passages.set(messageId, { length, voice: early.get(messageId) ?? "none", here: false });
    early.clear();
  };

  const tellAll = () => {
    for (const beat of beats) {
      beat.end = null;
      beat.passages.clear();
      if (!beat.givenUp) giveUp(beat);
    }
    settle();
  };

  // The fight as the server has it now. Once it is over nothing is kept.
  const setFight = (encounter: PublicEncounter | null, direct: boolean) => {
    const fought = fighting();
    now.encounter = encounter;
    if (direct) told = { ...told, encounter };
    if (fought && !fighting()) tellAll();
    // Who is missing on the board may be known only now.
    else if (masking() && now.board) show.board(boardShown());
  };

  // Whether an event says how something went, or tells it.
  const tellsOutcome = (beat: Beat, type: string, payload: Payload): boolean => {
    if (OUTCOMES.has(type)) return true;
    if (type === "fx") return !PLAIN_FX.has(String(payload.kind));
    if (WORDS.has(type)) return beat.silent;
    if (type === "message_added") {
      const author = (payload.message as { authorType?: string } | undefined)?.authorType;
      return author === "system" || (author === "dm" && beat.silent);
    }
    // Damage nobody threw by hand is what the blow did.
    if (type === "roll_result") return (payload.roll as StoredRoll).kind === "damage" && !payload.pendingRollId && payload.revealed !== true;
    // What changes a line that is itself kept (its picture, its translation).
    return !VOICE.has(type) && beats.some((each) => each.queue.some((entry) => entry.messageId !== undefined && entry.messageId === messageOf(payload)));
  };

  return {
    // What an event says about the wait. Read before anything is kept.
    note(type: string, seq: number | null, payload: Payload) {
      if (seq !== null) lastSeq = Math.max(lastSeq, seq);
      const messageId = String(payload.messageId ?? "");
      switch (type) {
        case "dm_status":
          setStatus(String(payload.state));
          break;
        case "message_added": {
          const message = payload.message as ({ id: string; authorType: string; content?: string } & Parameters<typeof isHaltedTurnNotice>[0]) | undefined;
          if (message && isHaltedTurnNotice(message)) {
            status = "idle";
            for (const beat of beats) beat.busy = false;
            tellAll();
          } else if (message?.authorType === "dm" && narrated) {
            land(message.id, message.content?.length ?? 0);
            // It is timed from the offer that follows, which may keep it.
            return;
          }
          break;
        }
        case "campaign_updated": {
          const settings = payload.gameSettings as { ttsEnabled?: boolean; dmMode?: DmMode } | undefined;
          voiced = settings?.ttsEnabled ?? voiced;
          if (settings?.dmMode && !aiTellsTheEnd(settings.dmMode)) {
            narrated = false;
            tellAll();
            beats = [];
          }
          break;
        }
        case "media_status":
          if (payload.kind === "tts") voiceAt(String(payload.targetId ?? ""), payload.state === "failed" || payload.state === "skipped" ? "over" : "coming");
          break;
        case "tts_stream":
        case "tts_ready":
          voiceAt(messageId, payload.heard === true ? "over" : "ready");
          break;
        case "narration_heard":
          // A screen that plays it itself goes by its own ears.
          if (!passageOf(messageId)?.here) voiceAt(messageId, payload.state === "done" ? "over" : "heard");
          break;
        case "table_paused":
        case "table_resumed":
          paused = type === "table_paused";
          break;
        case "encounter_updated":
          if (payload.calledOff === true) tellAll();
          break;
        default:
          return;
      }
      settle();
    },
    // Hands an event over: `apply` runs now, with what this screen may show
    // of it, or once its beat is told. True when it was kept.
    // `direct`: it was already told (an ending that waited), so it shows.
    offer(type: string, payload: Payload, apply: (payload: Payload) => void, direct = false): boolean {
      if (type === "encounter_updated") {
        const next = (payload.encounter as PublicEncounter | null | undefined) ?? null;
        if (!next || !enemyNumbers()) {
          setFight(next, direct);
          apply({ ...payload, encounter: encounterShown() });
          return false;
        }
      } else if (type === "sheet_updated") {
        const sheet = payload.sheet as CharacterSheet;
        now.sheets.set(sheet.id, sheet);
        if (direct) told.sheets.set(sheet.id, sheet);
        apply({ ...payload, sheet: sheetShown(sheet) });
        return false;
      } else if (type === "sheet_deleted") {
        now.sheets.delete(String(payload.sheetId));
      }
      const beat = direct ? undefined : open();
      let kept = false;
      if (beat && tellsOutcome(beat, type, payload)) {
        beat.queue.push({ type, ...(type === "message_added" ? { messageId: messageOf(payload) } : {}), run: () => apply(payload) });
        kept = true;
      } else if (beat && type === "roll_result" && typeof (payload.roll as StoredRoll).success === "boolean") {
        const roll = payload.roll as StoredRoll;
        beat.rolls.push(roll);
        apply({ ...payload, roll: maskRoll(roll) });
      } else {
        apply(payload);
      }
      if (type === "message_added") settle();
      return kept;
    },
    offerFight(encounter: PublicEncounter | null, apply: (encounter: PublicEncounter | null) => void, direct = false) {
      setFight(encounter, direct);
      apply(encounterShown());
    },
    offerBoard(board: PlayerMapView | null, apply: (board: PlayerMapView | null) => void, direct = false) {
      now.board = board;
      if (direct) told = { ...told, board };
      apply(boardShown());
    },
    // The whole table read again. What is still to be told is taken out of
    // it; a page that has only just opened has nothing to keep.
    offerSnapshot(
      next: BeatSnapshot,
      apply: (shown: Pick<BeatSnapshot, "encounter" | "sheets" | "rolls"> & { hides: (messageId: string) => boolean; trimmed: boolean }) => void,
      direct = false,
    ) {
      narrated = next.narrated;
      voiced = next.voiced;
      paused = next.paused;
      lastSeq = Math.max(lastSeq, next.lastSeq);
      const fought = fighting();
      now = { ...now, encounter: next.encounter, sheets: new Map(next.sheets.map((sheet) => [sheet.id, sheet])) };
      if (direct || !narrated || (fought && !fighting())) tellAll();
      const current = last();
      if (current) {
        // The events that told these may have been missed.
        for (const passage of next.passages) {
          if (passage.seq > current.startSeq) land(passage.id, passage.length);
          if (!passageOf(passage.id)?.here) voiceAt(passage.id, passage.voice);
        }
      }
      setStatus(next.dmStatus);
      settle();
      const head = beats.find((beat) => !beat.givenUp);
      const hiding = head !== undefined && masking();
      if (hiding) trimmed = true;
      const secret = new Set(
        hiding
          ? next.messages.filter((message) => message.seq > head.startSeq && (message.authorType === "system" || (message.authorType === "dm" && head.silent))).map((message) => message.id)
          : [],
      );
      const unjudged = new Set(beats.flatMap((beat) => beat.rolls.map((roll) => roll.id)));
      apply({
        encounter: encounterShown(),
        sheets: next.sheets.map(sheetShown),
        rolls: next.rolls.map((roll) => (unjudged.has(roll.id) ? maskRoll(roll) : roll)),
        hides: (messageId) => secret.has(messageId),
        trimmed: hiding,
      });
    },
    // This screen's own player took up a passage, or is through with it.
    playing(messageId: string) {
      const passage = passageOf(messageId);
      if (passage) passage.here = true;
      voiceAt(messageId, "heard");
      settle();
    },
    done(messageId: string) {
      const passage = passageOf(messageId);
      if (passage?.here) {
        passage.here = false;
        voiceAt(messageId, "over");
        settle();
      }
    },
    tellAll,
    // Whether someone is shown standing who has fallen: a refusal that says
    // so would tell it first.
    get hidesFall(): boolean {
      if (!masking()) return false;
      const enemies = new Map(now.encounter?.enemies.map((enemy) => [enemy.id, enemy]));
      return (
        (told.encounter?.enemies.some((enemy) => !isDown(enemy) && isDown(enemies.get(enemy.id))) ?? false) ||
        [...told.sheets.values()].some((sheet) => sheet.currentHp > 0 && (now.sheets.get(sheet.id)?.currentHp ?? 0) <= 0)
      );
    },
    // The page is leaving the table.
    drop() {
      beats = [];
      early.clear();
      trimmed = false;
      narrated = false;
      if (timer !== null) clearTimer(timer);
      if (vitalsTimer !== null) clearTimer(vitalsTimer);
      timer = null;
      vitalsTimer = null;
      timed = "";
    },
  };
}

export type BeatHold = ReturnType<typeof createBeatHold>;
