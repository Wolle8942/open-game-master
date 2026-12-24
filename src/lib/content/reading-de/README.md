# German publication readings

Same format as [the Russian readings](../reading-ru/README.md): each record is
keyed by `documentSlug:slug` and pins the print of the English it was made
from. Do not edit the JSON here. `node scripts/build-reading-de.mjs` writes it
together with `../names-de-srd.json`; `--check` fails when either is out of
date. The content pack has to be installed.

Where the words come from:

- **SRD entries** (spells, classes, one subclass each, species, magic items,
  gear, creatures, the acolyte): Wizards' official German SRD 5.1, as the
  rulebook ships it (`src/lib/rulebook/srd-5.1-de.json`). A few numbers the
  German print has wrong follow the content pack (`PRINT_FIXES` in the
  script).
- **Everything else**: `scripts/lib/reading-de-own.json`, with the subclass
  lines and lineage traits in `src/lib/i18n/de.json`. These are machine
  translations made with the SRD's terms and not yet read through by a second
  German speaker. Correct them there, then run the script.

Other publishers' books are not translated and read English.
