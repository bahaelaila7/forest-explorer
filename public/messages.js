'use strict';
/* The texts a run sends back (the server's src/Server.jl, src/PanEngine.jl, the Pan worker's scenario*.jl and config/params_yaml.jl, the browser's
   stream/sim.js), read into plain words ON THE PAGE: the texts themselves are matched by prefix elsewhere (Server.jl `_GENERATED`, "Pan volumes",
   `donor_re`, PanUI.recoverFromError, the tests) and stay as they are. No DOM here: node reads this file too (test/ui_messages.js).
     Messages.read(text)  -> { kind, text, original }   kind: 'problem' (something asked was not done, or part of the area was left out),
                                                          'data' (what stood in for missing data, and how much), 'method' (how the run was made)
     Messages.group(list) -> { problem: [...], data: [...], method: [...] } of read texts, in their order
     Messages.error(text, what) -> { text, original }      an error of the server or of the page itself, in a plain sentence
   A text that no pattern knows is shown as it came, as a problem: better said raw than hidden. */
const Messages = (() => {
  const n = s => Number(s).toLocaleString('en-US');
  const s1 = (k, one, many) => (+k === 1 ? one : many);
  const plural = (k, word) => `${n(k)} ${word}${+k === 1 ? '' : 's'}`;
  const pct = s => `${Math.round(Number(s) * 10) / 10} %`;
  const site = c => c === 'NA' ? 'any site quality' : 'site quality ' + c;              // "65|lu=NA": EPA level III ecoregion 65, site class cell
  const eco = e => { const m = /^(\w+)\|lu=(\w+)$/.exec(e); return m ? `ecoregion ${m[1]} (${site(m[2])})` : 'ecoregion ' + e; };
  const START = { 'state of': 'as of', 'started in': 'started in' };
  const startTail = (rest) => {                                                          // ", state of 2025; site class from the location for 3 of 4 stands"
    const m = /^(?:, (state of|started in) (\d{4}))?(?:; site class from the location for (\d+) of (\d+) stands)?$/.exec(rest || '');
    if (!m) return rest ? ' ' + rest : '';
    return (m[2] ? ` (${START[m[1]]} ${m[2]})` : '') + '.' + (m[3] ? ` Site quality was read from the place for ${n(m[3])} of ${plural(m[4], 'stand')}.` : '');
  };
  /* [pattern, kind, plain] — every text of the sources named above; test/ui_messages.js reads them and fails on one that no pattern takes */
  const P = [
    // ---- the server (src/Server.jl) ----
    [/^(\d+) of (\d+) stands are riparian \((\d+) acres\): the plan's cutting was not applied to them$/, 'problem',
      m => `${n(m[1])} of the ${n(m[2])} stands ${s1(m[1], 'is', 'are')} riparian (${n(m[3])} acres): riparian stands are not cut, so ${s1(m[1], 'it', 'they')} grew without the plan's cutting. ${s1(m[1], 'Its', 'Their')} results are in the totals.`],
    [/^(\d+) of (\d+) stands are riparian, but FVSjl runs the stands as one and does not leave them out of the plan's cutting \(the Pan engines do\)$/, 'problem',
      m => `${n(m[1])} of the ${n(m[2])} stands ${s1(m[1], 'is', 'are')} riparian, but FVSjl cut ${s1(m[1], 'it', 'them')} like the others: it runs all stands as one. To leave them uncut, choose a Pan engine (Biomass Succession, PnET or HBAD).`],
    [/^FVSjl: the selected stands use more than (\d+) distinct plots; the \d+ with the largest area were simulated$/, 'problem',
      m => `The stands draw on more than ${n(m[1])} inventory plots; FVSjl ran the ${n(m[1])} that cover the most ground and left the rest out. Choose fewer stands for a complete run.`],
    [/^not simulated \(no L4 ecoregion at the centroid, or outside the parameter set's ecoregions\): stand\(s\) (.+)$/, 'problem',
      m => `Not simulated: ${m[1]}. No ecoregion is known at their centre, or they lie outside the region the parameter set was made for. Choose a parameter set that covers them, or leave them out.`],
    [/^nothing of the vegetation source simulated for (.+) \(none of its pixels or micro-stands there, e.g. harvested; or plots outside the parameter set's ecoregions\)$/, 'problem',
      m => `Nothing was simulated for ${m[1]}: the vegetation data has no trees there (for example, cut since it was mapped), or its plots lie outside the parameter set's region.`],
    [/^(\d+) stand\(s\) have no generative cohorts \(not in the generative map, or bare\); they start empty \(regeneration only\)$/, 'data',
      m => `${plural(m[1], 'stand')} ${s1(m[1], 'has', 'have')} no vegetation in the generated map (not mapped, or bare ground): ${s1(m[1], 'it starts', 'they start')} without trees and only regrow.`],
    [/^harvest prescriptions: the owner class of most of the area's forest on the ownership map \((.+)\) is used for all of it; select stands to give each stand its own class$/, 'method',
      m => `Harvest as usual (prescriptions): the whole area was given one owner, "${m[1]}", the owner of most of its forest on the ownership map. Choose stands instead of a drawn area to give each stand its own owner.`],
    [/^(\d+) of (\d+) stands include FIA plots without curated cohorts \(mostly pre-2008 visits; (\d+) plot-uses, ([\d.]+) % of the selected area\): their vegetation comes from TreeMap donor plots of the same forest type$/, 'data',
      m => `In ${n(m[1])} of the ${n(m[2])} stands (${pct(m[4])} of the area) some inventory plots had no usable tree records (mostly visits before 2008): their trees were taken from a similar plot of the same forest type.`],
    [/^(\d+) of (\d+) TreeMap plots have no stand table \(the tables are of the plots on the map of Georgia and Florida\); they were not simulated$/, 'problem',
      m => `${n(m[1])} of the ${n(m[2])} inventory plots under the area were left out: HBAD4P has their stand tables only for Georgia and Florida.`],
    [/^initial vegetation: TreeMap 2022 CONUS \(each FIA plot's trees as measured, in 1997 to 2022, standing for the ground in 2022 as TreeMap means them; ages read from diameters\)(.*)$/, 'method',
      m => 'Start: TreeMap 2022 — each inventory plot\'s trees as they were measured (1997 to 2022), taken to stand for the ground in 2022; tree ages are estimated from diameters' + startTail(m[1])],
    [/^initial vegetation: (.+?) \(each FIA plot's trees as measured, in 1997 to 2022, standing for the ground in 2022 as TreeMap means them; ages read from diameters\)(.*)$/, 'method',
      m => `Start: ${m[1]} — each inventory plot's trees as they were measured (1997 to 2022), taken to stand for the ground in 2022; tree ages are estimated from diameters` + startTail(m[2])],
    [/^initial vegetation: (.+?) \(micro-stands, each the stand table of an FIA plot drawn by its AlphaEarth vectors; TreeMap-independent\)(.*)$/, 'method',
      m => `Start: ${m[1]} — small stands of about 1 ha, each given the measured trees of the inventory plot whose satellite signature fits it best (made without TreeMap)` + startTail(m[2])],
    [/^initial vegetation: (.+?) \(micro-stands, each a stand table read from the stand embedding: the model's decoded tables at the latent's draws, weighted by their fit to the micro-stand's AlphaEarth vectors; no tree list; TreeMap-independent\)(.*)$/, 'method',
      m => `Start: ${m[1]} — small stands of about 1 ha, each with a stand table that a model reads from its satellite signature; no single trees (made without TreeMap)` + startTail(m[2])],
    // ---- the server's Pan bridge (src/PanEngine.jl) and the browser's (stream/sim.js) ----
    [/^(\d+) of (\d+) plots not simulated by Pan: (.+) \(out_of_region = the AOI location is outside the parameter set's ecoregions; no_data = no FIA cohorts and no donor\)$/, 'problem',
      m => { const why = { out_of_region: 'outside the region of the parameter set', no_data: 'without tree records' };
        const parts = m[3].split(', ').map(x => { const k = /^(\d+) (\w+)$/.exec(x); return k ? `${n(k[1])} ${why[k[2]] || k[2].replace(/_/g, ' ')}` : x; });
        return `${n(m[1])} of the ${n(m[2])} inventory plots under the area were not simulated (${parts.join(', ')}); the rest of the area ran.`; }],
    [/^Pan volumes: FIA Region-4 species equations at each cohort's QMD and height \(total-stem ft³; board feet International ¼-inch\); carbon_total = live above \+ belowground \(roots ([\d.]+)×AG\); no dead-wood pools$/, 'method',
      m => `Volumes: the Forest Service's southern species equations at each tree group's mean diameter and height (whole stem, cubic feet; board feet by the International ¼-inch rule). Carbon: live trees above and below ground (roots ${m[1]} × above ground); dead wood is not counted.`],
    [/^(\d+) of (\d+) plots lie outside the ecoregions of “(.+)” and were run with “(.+)”$/, 'data',
      m => `${n(m[1])} of the ${n(m[2])} inventory plots lie outside the region of "${m[3]}": they were run with "${m[4]}".`],
    [/^(\d+) plots \(([\d.]+) % of the area\) start from another visit of the same plot, (\S+) years from TreeMap's at the median: the curated records lack that visit$/, 'data',
      m => `${plural(m[1], 'inventory plot')} (${pct(m[2])} of the area) start from another visit of the same plot (${m[3]} years apart at the median): the visit TreeMap used has no usable records.`],
    [/^(\d+) of (\d+) polygons could not be simulated and are left out: (.+)$/, 'problem',
      m => `${n(m[1])} of the ${n(m[2])} stands or areas could not be simulated and are left out of the totals: ${m[3]}. Run again to retry them.`],
    // ---- the Pan worker (landis_fe src/scenario.jl) ----
    [/^(\d+) plots \(([\d.]+) % of the area\) have no curated FIA cohorts \(mostly pre-2008 visits\); their vegetation comes from a TreeMap donor plot of the same forest type$/, 'data',
      m => `${plural(m[1], 'inventory plot')} (${pct(m[2])} of the area) had no usable tree records (mostly visits before 2008): their trees were taken from a similar plot of the same forest type.`],
    [/^(\d+) of (\d+) plots have no AOI location; their ecoregion, site class and soils come from the FIA plot's own location$/, 'data',
      m => `For ${n(m[1])} of the ${n(m[2])} inventory plots the place on the map was not known: their ecoregion, site quality and soils were read at the plot's own published location (which is blurred).`],
    [/^eco cell (\S+) not in the parameter set; used (\S+)$/, 'data',
      m => `The parameter set has no values for ${eco(m[1])}: those of ${eco(m[2])} were used.`],
    [/^EPA L3 (\S+) is outside the parameter set's region$/, 'problem',
      m => `Ecoregion ${m[1]} lies outside the region the parameter set was made for: its plots were not simulated.`],
    [/^([\d.]+) % of initial AGB is in species the parameter set cannot represent in those eco cells \(dropped\)$/, 'data',
      m => `${pct(m[1])} of the starting tree biomass is in species the parameter set does not hold for this region: those trees were left out at the start.`],
    [/^the actions 'disturb' \(a mortality that is no cutting\) and 'land_use_change' \(forest land lost\) act with HBAD4P only; this engine left them out$/, 'problem',
      () => 'The plan\'s "disturbance" and "land-use change" actions run with HBAD4P only: this engine left them out. Choose HBAD4P to run them.'],
    [/^the stand filters min_host_ba, host_species, host_dbh_lo \/ host_dbh_hi and area_pct_of act with HBAD4P only; this engine chose its stands without them$/, 'problem',
      () => 'The plan\'s stand filters by host trees run with HBAD4P only: this engine chose its stands without them. Choose HBAD4P to use them.'],
    [/^harvest prescriptions are experimental: stands are cut at random at the yearly rates of the first rule of their owner class they meet \(rules fitted to FIA remeasurements, (.+?); conv\/DECISIONS\.md C34\)(?:; (\d+) rule\(s\) of this run were edited)?(?:; the fitted rules cut about ([\d.]+) of the volume FIA's records give as cut in Florida and ([\d.]+) in Georgia|; with HBAD4P a planted clearcut shows its trees (\d+) years later, at 1 inch)$/, 'method',
      m => `Harvest as usual by prescriptions is experimental: each year a stand is cut at random, at the rate of the first rule of its owner class that fits it (rules fitted to remeasured inventory plots, ${m[1]}).` +
        (m[2] ? ` ${plural(m[2], 'rule')} ${s1(m[2], 'was', 'were')} changed for this run.` : '') +
        (m[3] ? ` The rules as fitted cut about ${Math.round(100 * m[3])} % of the volume the inventory records as cut in Florida, ${Math.round(100 * m[4])} % in Georgia.` : '') +
        (m[5] ? ` With HBAD4P a planted clearcut shows its trees ${m[5]} years later, at 1 inch.` : '')],
    [/^(harvest prescriptions|business-as-usual harvest) with PnET-Succession: this engine has no establishment, so a clearcut stand that is not planted stays empty$/, 'method',
      () => 'With PnET-Succession no new trees come in by themselves: a clearcut stand that is not planted stays empty.'],
    [/^business-as-usual harvest is experimental: stands are cut at random at the rates of a survival model fitted to FIA remeasurements \(([\d,]+) intervals, ([^)]*)\)(.*)$/, 'method',
      m => { let t = `Harvest as usual is experimental: stands are cut at random, at the rates of a model fitted to ${m[1]} remeasurements of inventory plots (${m[2]}).`, r = m[3];
        const lag = /; with HBAD4P a planted clearcut shows its trees (\d+) years later, at 1 inch$/.exec(r); if (lag) r = r.slice(0, lag.index);
        const held = /^; on held-out plots it expects ([\d.?]+) cuttings for each one recorded, on the years after 2017 ([\d.?]+) \(thinnings ([\d.?]+)\): too many$/.exec(r);
        const eight = /^; the model of the eight States, as a stand of this run lies outside Georgia and Florida or the run names it(?:; (.*))?$/.exec(r);
        if (held) t += ` Tested on plots it was not fitted to, it gives ${held[1]} cuttings for each one recorded; after 2017, ${held[2]} (thinnings ${held[3]}): too many.`;
        else if (eight) t += ' The older model of eight southern States was used: a stand of this run lies outside Georgia and Florida, or the run asks for it.' + (eight[1] ? ` Checked against the inventory: ${eight[1].replace(/^against the inventory over /, 'over ')}.` : '');
        else if (r) t += ' ' + r.replace(/^; /, '');
        if (lag) t += ` With HBAD4P a planted clearcut shows its trees ${lag[1]} years later, at 1 inch.`;
        return t; }],
    [/^business-as-usual harvest: a stand is cut once a cycle at most, and the model was fitted on intervals of about five years; cycles of (\d+) years cut fewer stands than five-year cycles$/, 'problem',
      m => `Harvest as usual cuts a stand at most once a period, and its model was fitted on periods of about five years: with periods of ${m[1]} years it cuts fewer stands than it should. Use periods of 5 years.`],
    [/^HBAD(2|3P): (\d+) plot visit\(s\) have no measured live trees with an estimated age; they start empty \(regeneration only\)$/, 'data',
      m => `${plural(m[2], 'inventory plot')} ${s1(m[2], 'has', 'have')} no measured live tree with an age estimate: ${s1(m[2], 'it starts', 'they start')} without trees and only regrow.`],
    [/^HBAD3P: the forested fraction of the subplots could not be read from (.+) \(SUBP_COND x COND\); stand densities use a = 1 \(no forest-area scaling\) and every subplot recruits$/, 'data',
      () => 'HBAD3P could not read which part of each inventory plot is forest: densities were taken as if all of it were, and every part of the plot regrows.'],
    [/^HBAD3P: (\d+) plot\(s\) have no plot-normal water index in the parameter set's table; the regional median ([\d.]+) was used \(W = Wn\)$/, 'data',
      m => `${plural(m[1], 'inventory plot')} ${s1(m[1], 'has', 'have')} no usual water supply in the parameter set: the region's middle value (${m[2]}) was used.`],
    [/^planting: species (\S+) cannot be represented in eco cell (\S+) \(skipped\)$/, 'problem',
      m => `Planting ${m[1]} was skipped in ${eco(m[2])}: the parameter set holds no values for that species there. Plant a species of the set's list.`],
    [/^HBAD3P: (.+) not found — the water index stays at the plot normal \(no climate response\)$/, 'problem',
      () => 'The climate data is not on the server: HBAD3P ran with each plot\'s usual water supply, so the climate asked for had no effect.'],
    [/^HBAD3P: (\d+) plot\(s\) have no L4 ecoregion; their water index stays at the plot normal$/, 'data',
      m => `${plural(m[1], 'inventory plot')} ${s1(m[1], 'has', 'have')} no known ecoregion: their water supply stays at its usual level (no climate effect).`],
    [/^HBAD3P: (\d+) plot\(s\) have no soil data; their water bucket uses AWC = ([\d.]+) mm$/, 'data',
      m => `${plural(m[1], 'inventory plot')} ${s1(m[1], 'has', 'have')} no soil data: a soil holding ${m[2]} mm of water was assumed.`],
    [/^HBAD3P: (\d+) plot\(s\) have no latitude; 33° was used for the day length of the PET$/, 'data',
      m => `${plural(m[1], 'inventory plot')} ${s1(m[1], 'has', 'have')} no latitude: 33° N was used for the day length.`],
    [/^PnET climate: (.+) not found — using the 1980–2025 cache \(later years repeat 2025\); climate scenarios unavailable$/, 'problem',
      () => 'The climate data is not on the server: PnET used the weather of 1980 to 2025 (later years repeat 2025), and a climate change asked for had no effect.'],
    [/^PnET: (\d+) plots have an L4 outside the climate cache; an L4 of the same L3 was used$/, 'data',
      m => `${plural(m[1], 'inventory plot')} lie in an ecoregion without weather data: the weather of a neighbouring ecoregion of the same larger region was used.`],
    [/^PnET: (\d+) of (\d+) located plots have no SOLUS soil data at their location; the FIA plot's soil \(or a loam default\) was used$/, 'data',
      m => `${n(m[1])} of the ${n(m[2])} inventory plots have no soil map data at their place: the plot's own soil record (or a loam) was used.`],
    // ---- business as usual (scenario_bau.jl) and the prescriptions (scenario_rx.jl) ----
    [/^(business-as-usual harvest|harvest prescriptions): (\d+) of (\d+) units have no inventory record of their stand \(age, origin, forest type(?:, earlier cutting)?\); (.*)$/, 'data',
      m => `Harvest as usual: ${n(m[2])} of the ${n(m[3])} stands have no inventory record of their stand: their age is the mean age of their trees, their forest type is unknown` +
        (/count as not planted/.test(m[4]) ? ', and they count as not planted (the most-cut rules, for plantations, do not reach them).' : '.')],
    [/^business-as-usual harvest: (\d+) of (\d+) stands have an owner on the map that the survival model does not know \(no owner data, tribal\); they are cut at the model's rates without an owner's effect/, 'data',
      m => `Harvest as usual: ${n(m[1])} of the ${n(m[2])} stands have an owner the model does not know (no owner data, or tribal land): they are cut at the model's general rates.`],
    [/^(business-as-usual harvest|harvest prescriptions): the origin \(planted or not\) of (\d+) of (\d+) stands is drawn at the start of every run from the chance their source gives \(a map stand's chance of being planted\)$/, 'method',
      m => `Harvest as usual: whether a stand was planted is not known for ${n(m[2])} of the ${n(m[3])} stands; each run draws it from the stand map's chance of being planted.`],
    [/^harvest prescriptions: (\d+) of (\d+) units have no level IV ecoregion on record; the rules' factor by ecoregion is 1 for them$/, 'data',
      m => `Harvest as usual: ${n(m[1])} of the ${n(m[2])} stands have no known ecoregion: the rules' adjustment by ecoregion was left out for them.`],
    [/^harvest prescriptions: (\d+) of (\d+) units have no owner class the rules know \(no owner data, tribal land\); (they take the rules of the class '(.+)' \(every owner together\)|they are not cut .*)$/, 'data',
      m => `Harvest as usual: ${n(m[1])} of the ${n(m[2])} stands have no owner the rules know (no owner data, or tribal land): ` + (m[4] ? 'they take the rules made for all owners together.' : 'they are not cut (the rules have no class for them).')],
    [/^harvest prescriptions: a clearcut was to be planted, but none of the species the rules plant is in this parameter set; left to seed in$/, 'problem',
      () => 'Harvest as usual: a clearcut was to be planted, but the parameter set holds none of the species the rules plant: it was left to seed in.'],
    [/^(\d+) generative stand\(s\) have no L4 ecoregion location; they were not simulated$/, 'problem',
      m => `${plural(m[1], 'stand')} of generated vegetation ${s1(m[1], 'has', 'have')} no known ecoregion and ${s1(m[1], 'was', 'were')} not simulated.`],
    [/^initial vegetation: generative stand cohorts \(TreeMap-independent\)(.*)$/, 'method',
      m => 'Start: generated vegetation (made without TreeMap)' + startTail(m[1])],
    // ---- HBAD4P (scenario_hbad4p.jl) ----
    [/^HBAD4P: this parameter set is a fit that was not accepted as a calibration/, 'method',
      () => 'This HBAD4P parameter set is a fit, not an accepted calibration (repeated fits do not agree). It was fitted to changes over 5 to 10 years: beyond about thirty years its stands grow denser than real stands hold. Compare runs with each other rather than reading one run\'s levels.'],
    [/^HBAD4P: this parameter set is a warm start from HBAD3P, not a calibration; its projections are for testing the engine only$/, 'method',
      () => 'This HBAD4P parameter set is a starting point taken from HBAD3P, not a calibration: use its results to test the engine only.'],
    [/^HBAD4P: (.+) not found; water, temperature and CO2 stay at the fit's typical values \(no climate response\)$/, 'problem',
      () => 'The climate data is not on the server: HBAD4P kept water, temperature and CO₂ at typical values, so the climate asked for had no effect.'],
    [/^HBAD4P: cohorts below 1 inch are not part of the stand table and were left out$/, 'data',
      () => 'Trees under 1 inch in diameter are not part of HBAD4P\'s stand tables: they were left out at the start.'],
    [/^HBAD4P: a planting without a species, and the default one \(FIA (\d+)\) is not in this parameter set; nothing planted$/, 'problem',
      m => `A planting named no species, and the usual one (FIA species ${m[1]}) is not in the parameter set: nothing was planted. Name a species in the action.`],
    [/^land-use change: (\d+) of (\d+) stands, ([\d.]+) of ([\d.]+) acres, left forest in this run; their rows are empty from then on$/, 'method',
      m => `Land-use change: ${n(m[1])} of the ${n(m[2])} stands (${m[3]} of ${m[4]} acres) stopped being forest in this run; from then on they hold no trees.`],
    // ---- a parameter file (config/params_yaml.jl) ----
    [/^parameters not in the file, defaults used: (.+)$/, 'data', m => `The file does not set ${m[1]}: default values were used.`],
    [/^SUFFICIENT_LIGHT should be 6 shade classes × 5 tolerance classes$/, 'problem', () => 'The light table (SUFFICIENT_LIGHT) has the wrong size: it should have 6 rows of shade and 5 columns of shade tolerance.'],
    [/^SUFFICIENT_LIGHT corner \(tolerance 5, shade class 5\) is (\S+); the recommended value is (\S+) \(no growing space under the deepest shade\)$/, 'method',
      m => `The light table gives the most shade-tolerant species ${m[1]} under the deepest shade; ${m[2]} is advised (no room to grow there).`],
    [/^species_map: (\S+) → (\S+), but \S+ is not a parameter species$/, 'problem', m => `The file maps species ${m[1]} to ${m[2]}, which it does not define: trees of ${m[1]} cannot be simulated with it.`],
  ];
  /* the server folds a note of one stand ("stand 7: …") and of several ("3 stands: … (see details)"; the browser: "3 stands, the first of them: …") */
  const WRAP = [[/^stand (-?\d+): (.+)$/s, (m, inner) => `Stand ${m[1]}: ${inner}`],
                [/^patch (\d+): (.+)$/s, (m, inner) => `Area ${m[1]}: ${inner}`],
                [/^(\d+) stands(?:, the first of them)?: (.+) \(see details\)$/s, (m, inner) => `In ${n(m[1])} stands (the first of them shown; all in the details): ${inner}`]];
  function read(text) {
    const original = String(text == null ? '' : text);
    for (const [re, kind, say] of P) { const m = re.exec(original); if (m) return { kind, text: say(m), original }; }
    for (const [re, wrap] of WRAP) { const m = re.exec(original); if (m) { const r = read(m[2]); return { kind: r.kind, text: wrap(m, r.text), original }; } }
    return { kind: 'problem', text: original, original };
  }
  function group(list) {
    const out = { problem: [], data: [], method: [] };
    for (const t of list || []) { const r = read(t); out[r.kind].push(r); }
    return out;
  }
  /* errors: the server's `error` texts and the page's own; [pattern, plain] */
  const E = [
    [/Failed to fetch|NetworkError|Load failed|ECONNREFUSED/i, () => 'The server cannot be reached: it may have stopped. Start it again, then reload the page.'],
    [/Unexpected token|is not valid JSON|JSON\.parse/i, () => 'The server answered with something that is not data (it may be restarting). Wait a moment and try again.'],
    [/^no plots resolved in the AOI$/, () => 'No forest inventory plots lie under this area: draw it over forest, or choose another vegetation data source.'],
    [/^select 1–(\d+) stands \(got (\d+)\)$/, m => `A run takes 1 to ${n(m[1])} stands or areas; ${n(m[2])} are chosen. Remove some.`],
    [/^two polygons of the request have the same id$/, () => 'Two of the chosen polygons have the same number: remove one and choose it again.'],
    [/^polygon (-?\d+) is not a delineated stand: it has no cohorts of its own/, m => `Area ${Math.abs(m[1])} is a drawn area, not a mapped stand: it has no vegetation of its own. Set "Vegetation of the area" to automatic.`],
    [/^generative stand vegetation runs on the Pan engines only/, () => 'Generated stand vegetation runs on the Pan engines only: choose Biomass Succession, PnET or HBAD.'],
    [/holds stand tables, not FIA plots: it runs on the Pan engines only/, () => 'This vegetation data holds stand tables, not inventory plots: it runs on the Pan engines only. Choose Biomass Succession, PnET or HBAD.'],
    [/^unknown vegetation source "(.*)"$/, m => `The server does not know the vegetation data "${m[1]}": reload the page.`],
    [/^HBAD4P starts from stand tables, and the file of TreeMap's is not there/, () => 'HBAD4P needs the stand tables of TreeMap, which are not on this server: choose another engine or data source.'],
    [/^the ownership map is not on this server/, () => 'The ownership map is not on this server: choose an owner in the harvest action.'],
    [/^unknown params_id/, () => 'The server no longer knows this parameter set (it was restarted): upload it again.'],
    [/^the parameter set is for plugin '(.+)', but the engine is (.+)$/, m => `This parameter set is for ${m[1]}, but the engine chosen is ${m[2]}: choose the matching engine or another set.`],
    [/^unknown Pan engine (.+)$/, m => `The server does not know the engine "${m[1]}": reload the page.`],
    [/^this version of Forest Explorer has no such engine: it runs in the browser alone$/, () => 'This page runs in the browser alone and has no such engine here.'],
    [/^the maps cannot be reached: is there a network\?/, () => 'The maps cannot be reached: check the network connection.'],
    [/^stands file not found: (.+)$/, () => 'The stands file is not on the server.'],
    [/^HTTP (\d+)$|^(\d{3})$/, m => `The server answered with an error (${m[1] || m[2]}).`],
  ];
  const WHAT = { 'AOI error': 'The area could not be read', 'area error': 'The area could not be read', 'simulate error': 'The run failed', 'JS error': 'Something went wrong on the page', 'UI init error': 'Part of the page did not start',
                 'upload error': 'The file could not be read', 'report error': 'The report could not be made', 'plan load error': 'The plan file could not be read', 'startup error': 'The page could not start',
                 'map error': 'The map could not load something', error: 'Something went wrong' };
  function error(text, what) {
    let msg = String(text && text.message || text || ''); const original = what ? `${what}: ${msg}` : msg;
    const w = /^\w*(?:Exception|Error)\("(.*)"\)$/s.exec(msg); if (w) msg = w[1].replace(/\\"/g, '"');      // the server sends string(e): ErrorException("…")
    for (const [re, say] of E) { const m = re.exec(msg); if (m) return { text: say(m), original }; }
    return { text: (WHAT[what] || WHAT.error) + (msg ? ': ' + msg : '.'), original };
  }
  return { read, group, error, patterns: P };
})();
if (typeof module !== 'undefined') module.exports = Messages;
