"""The names of the species codes, for the page's species checklists: public/species_names.js
  python -I scripts/species_names.py FIADB.duckdb        (a FIADB that holds REF_SPECIES; read only)
Source: FIA's reference table REF_SPECIES (public): SPECIES_SYMBOL (the USDA PLANTS symbol, which the parameter sets of the Pan engines use) and
COMMON_NAME, as FIA writes it. A symbol with two names would be an error (there is none)."""
import json, os, sys
import duckdb
HERE = os.path.dirname(os.path.abspath(__file__)); out = os.path.join(os.path.dirname(HERE), 'public', 'species_names.js')
rows = duckdb.connect(sys.argv[1], read_only=True).execute("select SPECIES_SYMBOL, COMMON_NAME from REF_SPECIES where SPECIES_SYMBOL is not null and COMMON_NAME is not null order by SPECIES_SYMBOL, COMMON_NAME").fetchall()
names = {}
for s, n in rows:
    s, n = s.strip(), ' '.join(n.split())
    if s in names and names[s] != n: sys.exit(f'{s} has two names: {names[s]!r} and {n!r}')
    names[s] = n
assert len(names) > 2000 and names['PITA'] == 'loblolly pine', len(names)
body = ',\n'.join(f'  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}' for k, v in sorted(names.items()))
open(out, 'w', encoding='utf-8').write("'use strict';\n/* The common names of the species codes (USDA PLANTS symbols), from FIA's reference table REF_SPECIES. Made by scripts/species_names.py:\n   do not edit by hand. */\nconst SPECIES_NAMES = {\n" + body + "\n};\nif (typeof module !== 'undefined') module.exports = SPECIES_NAMES;      // for the node test\n")
print(f'{out}: {len(names):,} species, {os.path.getsize(out):,} bytes')
