"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GameIcon } from "@/components/ui/GameIcon";
import { classDisplayNameFor } from "@/lib/characters/class-words";
import { classFeatureName, contentName, subclassName } from "@/lib/content/names";
import { useLowEffects, useReducedMotion } from "@/lib/effects-mode";
import { describeFeature } from "@/lib/help";
import type { IconRef } from "@/lib/icons";
import { useLocale, useT } from "@/lib/locale";
import type { CharacterSheet } from "@/lib/schemas/sheet";
import { speakerFaces } from "@/lib/speaker-faces";
import { useEscapeToSkip } from "@/app/campaigns/[campaignId]/moment-parts";
import { cardAt, clear, drawHero, drawParty, ease, HERO_MS, loadFigure, mix, PARTY_MS, ramp, settle, spring, STAGE, type Figure, type Layers } from "@/app/campaigns/[campaignId]/tv-level-up-canvas";
import { climbs, firstSentence, gainsOf, lookOf, owedLevel, type Climb, type Gain } from "@/app/campaigns/[campaignId]/tv-level-up-logic";
import type { CampaignState } from "@/app/campaigns/[campaignId]/useCampaignStream";
import { useToldAloud } from "@/app/campaigns/[campaignId]/useToldAloud";

// More than this cannot be read across a room; the rest are named in a line.
const MOST = 3;
// A TV set to keep still shows one moment of the scene, as long as it takes
// to read.
const STILL_MS = { party: 6_000, hero: 9_000 };
const STILL_AT = { party: 4, hero: 9.8 };
// A picture that does not come must not hold the scene up.
const PICTURE_MS = 5_000;

type Act = { key: string; heroes: CharacterSheet[]; before: CharacterSheet | null };
type Waiting = { sheets: CharacterSheet[]; earned: string[]; taken: Climb<CharacterSheet>[] };

// The level-up on the TV. First the whole party's: whose experience has
// earned a level stand as shadows in the light while their players go to
// choose. Then each hero's own, as soon as their choices are made: out of the
// shadow, with what the level gave them. `busy`: the dice are out.
export function TvLevelUp({ campaignId, state, busy }: { campaignId: string; state: CampaignState; busy: boolean }) {
  const [waiting, setWaiting] = useState<Waiting>({ sheets: state.sheets, earned: [], taken: [] });
  const [act, setAct] = useState<Act | null>(null);
  if (waiting.sheets !== state.sheets) {
    const news = climbs(waiting.sheets, state.sheets);
    // Two levels taken in a row are one climb, from the first sheet.
    const taken = news.taken.filter(({ id }) => !waiting.taken.some((each) => each.id === id));
    setWaiting({ sheets: state.sheets, earned: [...new Set([...waiting.earned, ...news.earned])], taken: [...waiting.taken, ...taken] });
  }
  const told = useToldAloud(state);
  const covered = busy || state.encounter?.status === "active" || Boolean(state.curtain || state.handout || state.titleCard || state.scare || state.safetyPause);
  const sheets = new Map(state.sheets.map((sheet) => [sheet.id, sheet]));
  const earned = waiting.earned.flatMap((id) => sheets.get(id) ?? []).filter((sheet) => owedLevel(sheet) !== null);
  const climb = waiting.taken.find(({ id }) => sheets.has(id));
  const next: Act | null = earned.length
    ? { key: `party ${earned.map((sheet) => sheet.id).join()}`, heroes: earned, before: null }
    : climb
      ? { key: `hero ${climb.id} ${sheets.get(climb.id)!.level}`, heroes: [sheets.get(climb.id)!], before: climb.before }
      : null;
  const ready = !act && told && !covered && next ? next.key : "";
  const newest = useRef(next);
  useEffect(() => {
    newest.current = next;
  });
  useEffect(() => {
    if (!ready) return;
    // A breath after the last word; the party's awards come one by one.
    const timer = window.setTimeout(() => {
      const now = newest.current;
      if (!now) return;
      setAct(now);
      setWaiting((before) => (now.before ? { ...before, taken: before.taken.filter(({ id }) => id !== now.heroes[0].id) } : { ...before, earned: [] }));
    }, 900);
    return () => window.clearTimeout(timer);
  }, [ready]);
  return act ? <Scene key={act.key} campaignId={campaignId} act={act} onDone={() => setAct(null)} /> : null;
}

type Card = { icon: IconRef; label: string; name: string; text: string };

function useCards(act: Act): { cards: Card[]; more: string } {
  const t = useT();
  const locale = useLocale();
  return useMemo(() => {
    if (!act.before) return { cards: [], more: "" };
    const now = act.heroes[0];
    const cardOf = (gain: Gain): Card => {
      if (gain.kind === "slots") {
        return { icon: { kind: "feature", key: "Spellcasting" }, label: t("New"), name: t("Spell slots"), text: `${gain.from} → ${gain.to}` };
      }
      const { kind, name, classId } = gain;
      const family = `class-${classId}`;
      if (kind === "spell") return { icon: { kind: "spell", key: name, family: `class-${now.class}` }, label: t("New spell"), name: contentName("spells", name, locale), text: "" };
      if (kind === "subclass") return { icon: { kind: "family", key: family }, label: t("Subclass"), name: subclassName(classId, name, locale), text: "" };
      // Rules text with no translation would stand in English among the rest.
      const rule = (language: typeof locale) => describeFeature(classId, now.subclass, name, language) ?? "";
      const text = locale !== "en" && rule(locale) === rule("en") ? "" : firstSentence(rule(locale));
      if (kind === "feat") return { icon: { kind: "feat", key: name }, label: t("Feat"), name: contentName("feats", name, locale), text };
      const [label, ...rest] = classFeatureName(classId, name, locale).split(": ");
      return { icon: { kind: "feature", key: name, family }, label: rest.length ? label : t("New"), name: rest.join(": ") || label, text };
    };
    const all = gainsOf(act.before, now).map(cardOf);
    return { cards: all.slice(0, MOST), more: all.slice(MOST).map((card) => card.name).join(", ") };
  }, [act, t, locale]);
}

// Where the heroes of a party stand, either side of the number.
function placesFor(count: number): number[] {
  return Array.from({ length: count }, (_, i) => 960 + (i % 2 ? 1 : -1) * (480 + Math.floor(i / 2) * 270));
}

function Scene({ campaignId, act, onDone }: { campaignId: string; act: Act; onDone: () => void }) {
  const t = useT();
  const locale = useLocale();
  const lowEffects = useLowEffects();
  const reduced = useReducedMotion();
  const [still] = useState(lowEffects || reduced);
  const { cards, more } = useCards(act);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEscapeToSkip(true, onDone);
  const solo = act.before !== null;
  const hero = act.heroes[0];
  const levels = new Set(act.heroes.map((sheet) => (solo ? sheet.level : owedLevel(sheet))));
  const level = levels.size === 1 ? [...levels][0] : null;
  const hp = solo ? { from: act.before!.maxHp, to: hero.maxHp } : null;
  const steps = cards.length;

  useEffect(() => {
    const veil = root.current;
    const box = stage.current;
    if (!veil || !box) return;
    let gone = false;
    let frame = 0;
    let end = 0;
    const part = (name: string) => box.querySelector<HTMLElement>(`[data-part="${name}"]`);
    const show = (element: Element | null, opacity: number, transform = "") => {
      if (!(element instanceof HTMLElement)) return;
      element.style.opacity = String(opacity);
      element.style.visibility = opacity > 0 ? "visible" : "hidden";
      element.style.transform = transform;
    };
    const fit = () => {
      const scale = Math.min(veil.clientWidth / STAGE.width, veil.clientHeight / STAGE.height);
      box.style.transform = `translate(-50%, -50%) scale(${scale})`;
    };
    fit();
    window.addEventListener("resize", fit);
    const inkOf = (name: string) => (part(name) as HTMLCanvasElement | null)?.getContext("2d") ?? null;
    const back = inkOf("back");
    const front = inkOf("front");
    const layers: Layers | null = back && front ? { back, front } : null;
    const look = lookOf(hero.class);
    const cardRows = [...box.querySelectorAll<HTMLElement>("[data-part=cards] > li")];
    const figures = [...box.querySelectorAll<HTMLElement>("[data-figure]")];

    // A portrait stands in for a full figure. Its shadow would be an empty
    // box, and it hides the number behind it but for a rag of its top.
    const framed = new Set<HTMLElement>();

    const place = (element: HTMLElement, x: number, y: number, scale: number, opacity: number, colour: number, aura: number) => {
      show(element, opacity, `translate(${x - 302.5}px, ${y - 957}px) scale(${scale})`);
      const [glow, , lit] = element.children;
      if (glow instanceof HTMLElement) glow.style.opacity = String(aura);
      if (lit instanceof HTMLElement) lit.style.opacity = String(colour);
    };
    const flash = (x: number, opacity: number, colour: string) => {
      const light = veil.querySelector<HTMLElement>("[data-part=flash]");
      if (light) light.style.background = `radial-gradient(ellipse 75% 85% at ${(x / STAGE.width) * 100}% 48%, #fff 0, #fffdf4 22%, rgba(${colour},0.85) 60%, rgba(${colour},0.45))`;
      show(light, ease(opacity));
    };

    const drawAll = (at: number) => {
      const alpha = 1 - ramp(at, 6.4, 7.4);
      veil.style.setProperty("--veil", String(ease(ramp(at, 0, 0.9)) * alpha));
      if (layers) {
        clear(layers);
        drawParty(layers, at, alpha);
      }
      const places = placesFor(figures.length);
      const size = figures.length > 2 ? 0.74 : 0.95;
      figures.forEach((figure, i) => {
        const inward = Math.sign(960 - places[i]);
        place(figure, places[i] - inward * mix(-40, 0, ease(ramp(at, 0.5, 6))), STAGE.feet, size, ease(ramp(at, 0.5, 1.6)) * alpha, framed.has(figure) ? ramp(at, 1.6, 2.2) : 0, 0.9 * ramp(at, 1.6, 2.2));
      });
      flash(960, ramp(at, 1.45, 1.6) * (1 - ramp(at, 1.6, 2.4)), "255,205,110");
      const lands = spring(ramp(at, 1.6, 2.3));
      show(part("number"), Math.min(1, Math.max(0, lands)) * alpha, `translate(510px, 10px) scale(${mix(1.7, 0.86, lands)})`);
      show(part("title"), ease(ramp(at, 2.3, 3)) * alpha, `translateY(${mix(30, 0, settle(ramp(at, 2.3, 3.1)))}px)`);
    };

    // Where the hero goes home to: their face beside the map, if it is up.
    let home: { x: number; y: number } | null = null;
    const findHome = () => {
      const face = document.querySelector(`[data-tv-face="${CSS.escape(hero.id)}"] .tv-face-frame`)?.getBoundingClientRect();
      const frame = box.getBoundingClientRect();
      const scale = frame.width / STAGE.width || 1;
      home = face ? { x: (face.x + face.width / 2 - frame.x) / scale, y: (face.y + face.height / 2 - frame.y) / scale } : null;
    };
    const drawOne = (at: number) => {
      const alpha = 1 - ease(ramp(at, 11.6, 12.1));
      const aside = ease(ramp(at, 4.3, 5.2));
      const cx = mix(960, 480, aside);
      veil.style.setProperty("--veil", String(ease(ramp(at, 0, 0.8)) * (1 - ease(ramp(at, 12, 12.8)))));
      if (layers) {
        clear(layers);
        drawHero(layers, look, { t: at, cx, aside, alpha, cards: cardRows.map((row) => ({ x: 1085, y: (row.offsetParent as HTMLElement | null) ? row.offsetTop + (row.offsetParent as HTMLElement).offsetTop + row.offsetHeight / 2 : 540 })) });
      }
      if (at < 11.6) home = null;
      else if (!home) findHome();
      const away = home ? ease(ramp(at, 11.7, 12.4)) : 0;
      const aloft = Math.sin(ramp(at, 2.35, 3.7) * Math.PI) * 46;
      for (const figure of figures) {
        place(
          figure,
          mix(cx, home?.x ?? cx, away),
          mix(STAGE.feet - aloft, (home?.y ?? 0) + 50, away),
          mix(mix(0.93, 1, settle(ramp(at, 2.3, 3))), 0.12, away),
          ease(ramp(at, 0.7, 1.5)) * (home ? 1 - ramp(at, 12.2, 12.45) : alpha),
          ramp(at, 2.38, 2.6),
          ramp(at, 1.2, 2.2) * mix(1, 0.55, ramp(at, 3, 5)),
        );
      }
      const lands = ramp(at, 2.45, 3);
      show(part("number"), framed.size > 0 ? 0 : Math.min(1, lands * 3) * alpha * mix(1, 0.5, aside), `translate(${cx - 450}px, 20px) scale(${mix(2.1, 1.12, spring(lands))})`);
      show(part("title"), ease(ramp(at, 2.8, 3.3)) * (1 - ramp(at, 4.1, 4.5)), `translateY(${mix(40, 0, settle(ramp(at, 2.8, 3.4)))}px)`);
      flash(cx, ramp(at, 2.3, 2.42) * (1 - ramp(at, 2.42, 3.1)), look.colour);
      show(part("gains"), ease(ramp(at, 4.8, 5.4)) * alpha, `translateX(${mix(60, 0, settle(ramp(at, 4.8, 5.5)))}px)`);
      if (hp) {
        const now = mix(hp.from, hp.to, ease(ramp(at, 5.5, 6.4)));
        const count = part("hp");
        if (count) count.textContent = String(Math.round(now));
        const bar = part("bar");
        if (bar) bar.style.width = `${(now / Math.max(1, hp.from, hp.to)) * 100}%`;
        show(part("plus"), ramp(at, 6.2, 6.5));
      }
      cardRows.forEach((row, i) => {
        const p = ramp(at, cardAt(i), cardAt(i) + 0.5);
        show(row, Math.min(1, p * 2.5), `translateY(${mix(-24, 0, spring(p))}px) scale(${mix(1.18, 1, settle(p))})`);
      });
      show(part("more"), ramp(at, cardAt(steps) - 0.3, cardAt(steps) + 0.1));
    };

    const draw = solo ? drawOne : drawAll;
    const kind = solo ? "hero" : "party";
    // Shown before the pictures are in: the veil is still clear then.
    draw(0);

    const begin = () => {
      if (gone) return;
      if (still) {
        draw(STILL_AT[kind]);
        end = window.setTimeout(() => done.current(), STILL_MS[kind]);
        return;
      }
      // The TV has no player; the screens that have one sound it.
      void fetch(`/api/campaigns/${campaignId}/board-sound`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ levelUp: solo ? look.magic : "party" }),
      }).catch(() => undefined);
      const length = solo ? HERO_MS : PARTY_MS;
      const from = performance.now();
      // The clock is the wall's, so a slow screen drops frames and stays with
      // the sound.
      const step = (now: number) => {
        const at = now - from;
        if (at >= length) {
          done.current();
          return;
        }
        draw(Math.max(0, at) / 1000);
        frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
      // A window nobody sees is given no frames, and would hold the next one.
      end = window.setTimeout(() => done.current(), length + 1_000);
    };

    const pictures = act.heroes.map((sheet, i) =>
      loadFigure(`/api/campaigns/${campaignId}/figures/${sheet.id}`, speakerFaces({ kind: "pc", id: sheet.id, name: sheet.name }, new Map([[sheet.id, sheet]])) ?? [], lookOf(sheet.class).colour)
        .then((figure: Figure | null) => {
          if (gone || !figure) return;
          if (figure.framed) framed.add(figures[i]);
          figures[i].replaceChildren(figure.aura, figure.shadow, figure.hero);
        })
        .catch(() => undefined),
    );
    let late = 0;
    void Promise.race([Promise.all(pictures), new Promise((resolve) => (late = window.setTimeout(resolve, PICTURE_MS)))]).then(begin);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(end);
      window.clearTimeout(late);
      window.removeEventListener("resize", fit);
    };
    // A scene is one act from start to end: it is keyed by it, and a sheet
    // that changes meanwhile must not start it over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={root} className="tv-ascent" data-tv-level-up={solo ? hero.id : "party"}>
      <div className="tv-ascent-veil" />
      <div ref={stage} className="tv-ascent-stage" role="status">
        <canvas data-part="back" width={960} height={540} aria-hidden="true" />
        {level ? <span data-part="number" className="tv-ascent-number" aria-hidden="true">{level}</span> : null}
        {act.heroes.map((sheet) => (
          <span key={sheet.id} data-figure={sheet.id} className="tv-ascent-figure" aria-hidden="true" />
        ))}
        <canvas data-part="front" width={960} height={540} aria-hidden="true" />
        {solo ? (
          <div data-part="gains" className="tv-ascent-gains">
            <p className="tv-ascent-name">{hero.name}</p>
            <p className="tv-ascent-class">{classDisplayNameFor(hero.class, locale)} · {t("Level {level}", { level: hero.level })}</p>
            {hp ? (
              <p className="tv-ascent-hp">
                <span data-part="hp" className="tv-ascent-hp-now">{hp.to}</span>
                <span className="tv-ascent-bar"><span data-part="bar" /></span>
                <span data-part="plus" className="tv-ascent-plus">{hp.to > hp.from ? `+${hp.to - hp.from} ` : ""}{t("HP")}</span>
              </p>
            ) : null}
            <ul data-part="cards">
              {cards.map((card, i) => (
                <li key={i}>
                  <GameIcon icon={card.icon} size="size-[116px]" />
                  <span className="tv-ascent-words">
                    <span className="tv-ascent-label">{card.label}</span>
                    <span className="tv-ascent-gain">{card.name}</span>
                    {card.text ? <span className="tv-ascent-text">{card.text}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {more ? <p data-part="more" className="tv-ascent-more">{t("Also: {list}", { list: more })}</p> : null}
          </div>
        ) : null}
        <div data-part="title" className="tv-ascent-title">
          <p>{solo ? hero.name : t("Level up")}</p>
          <p>{solo ? t("reaches level {level}", { level: hero.level }) : t("Pick up your devices and choose what you have learned.")}</p>
        </div>
      </div>
      <div data-part="flash" className="tv-ascent-flash" />
      {/* A tap anywhere moves on. */}
      <button type="button" className="tv-ascent-skip" onClick={onDone}><span>{t("Skip")}</span></button>
    </div>
  );
}
