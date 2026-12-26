import { textKey } from "@/lib/language/text-logic";
import { LIMITS, remapDoc, type Entry, type WorldDoc } from "@/lib/worldforge/model";

// Two entries that turned out to be one person (src/lib/codex/merge.ts): the
// document as it reads once `from` is `to`. What was written on either page
// is kept, the kept page's words first; every link, event, secret and pin of
// the other points at the page that stays. Pure: the caller writes it.
export function foldRef(doc: WorldDoc, from: string, to: string): WorldDoc {
  const entries = { ...doc.entries };
  const gone = entries[from];
  delete entries[from];
  if (gone) {
    entries[to] = entries[to] ? foldEntry(entries[to], gone) : gone;
  }
  const moved = remapDoc({ ...doc, entries }, (ref) => (ref === from ? to : ref));
  const said = new Set<string>();
  const links = moved.links.filter((link) => {
    const key = `${link.from}|${link.to}|${textKey(link.label)}`;
    // A tie between the two pages is a tie of one person to themselves.
    if ((link.from === to && link.to === to) || said.has(key)) {
      return false;
    }
    said.add(key);
    return true;
  });
  const origins = doc.origins ? { ...doc.origins } : undefined;
  delete origins?.[`entries/${from}`];
  return { ...moved, links, ...(origins ? { origins } : {}) };
}

function foldEntry(keep: Entry, gone: Entry): Entry {
  const text = (mine: string, theirs: string, max: number) =>
    !theirs.trim() || mine.includes(theirs.trim()) ? mine : (mine.trim() ? `${mine.trimEnd()}\n\n${theirs}` : theirs).slice(0, max);
  const bindings = [...keep.bindings, ...gone.bindings.filter((one) => !keep.bindings.some((mine) => mine.kind === one.kind && mine.ref === one.ref))];
  return {
    ...keep,
    article: text(keep.article, gone.article, LIMITS.article),
    hiddenTruth: text(keep.hiddenTruth, gone.hiddenTruth, LIMITS.article),
    notes: text(keep.notes, gone.notes, LIMITS.article),
    fields: { ...gone.fields, ...keep.fields },
    aliases: [...new Set([...keep.aliases, ...gone.aliases])],
    tags: [...new Set([...keep.tags, ...gone.tags])],
    image: keep.image || gone.image,
    wfId: keep.wfId || gone.wfId,
    folderId: keep.folderId || gone.folderId,
    bindings,
  };
}
