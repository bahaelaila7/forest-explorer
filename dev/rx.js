/* Harvest prescriptions (Pan src/scenario_rx.jl; conv/DECISIONS.md C34, C35): the plan action `rx_harvest`, beside the survival model's
   `bau_harvest`. An owner class has two ordered lists of rules, harvest (a clearcut) and thinning (thinning, partial and other cuts); a stand
   takes the FIRST rule it meets in EACH list, and a list's yearly chances are multiplied by its factors of the stand's level IV ecoregion and
   site class. The lists and their factors are shown as tables that can be changed for a run: the changed classes travel with the plan
   (action.rules); the file on the server is never written. */
const RxUI = (() => {
  const KINDS = ['clearcut', 'thinning', 'partial', 'other cut'];
  const OWNERS = [['family', 'private: family'], ['corporate', 'private: corporate'], ['timber investment', 'private: timber investment (TIMO / REIT)'], ['state and local', 'state and local'], ['national forest', 'national forest'],
                  ['other federal', 'other federal'], ['unknown', 'owner not known (every owner together)'],
                  ['map', "from the ownership map (each stand's own)"], ['recorded', 'as recorded for each inventory plot']];
  const NCLASS = 7;                                                         // the classes with rules of their own: the six owner classes and `unknown` (CONV C34 am. 4)
  const CLASSES = OWNERS.slice(0, NCLASS).map(o => o[0]);
  const COLS = ['stand_age', 'ba', 'qmd', 'height', 'softwood_share', 'dstrb_years', 'cut_years'];
  const SHORT = { stand_age: ['stand age', 'yr'], ba: ['basal area', 'ft²/ac'], qmd: ['mean diameter', 'in'], height: ['height', 'ft'], softwood_share: ['softwood share', ''],
                  dstrb_years: ['years since a disturbance', 'yr'], cut_years: ['years since a cutting', 'yr'] };
  const REGION = { GAFL: 'Georgia and Florida' };
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = x => JSON.parse(JSON.stringify(x));
  const g = x => String(Math.round(x * 1000) / 1000);
  let FILE = null, FILE_ERR = '', loading = null, OWNER_MAP = true;      // OWNER_MAP: the server has the ownership map (its answer's X-Owner-Map)
  const ui = { open: {}, cond: {}, set: {}, fac: {} };          // per action index: the rules panel is open; the rule whose conditions are being changed; the list shown; the ecoregions' factors are shown
  const SETS = ['harvest', 'thinning'], AREAS = [['site_class', 'site class (1 the best)'], ['l4', 'level IV ecoregion']];
  const lists = cl => cl.sets ? SETS.filter(q => cl.sets[q]) : ['all'];           // a class given as one list (`rules`) is one list of every kind
  const listOf = (cl, q) => cl.sets ? cl.sets[q] : cl;                            // a list: its rules, kinds, areas
  const kindsOf = (cl, q) => cl.sets ? (cl.sets[q].kinds || []) : KINDS;
  const allRules = cl => lists(cl).flatMap(q => listOf(cl, q).rules || []);
  const curSet = (i, cl) => { const ls = lists(cl); return ls.includes(ui.set[i]) ? ui.set[i] : ls[0]; };

  function load(then) {
    if (FILE || FILE_ERR) return;
    if (!loading) loading = fetch('/api/rx_rules').then(r => { OWNER_MAP = r.headers.get('X-Owner-Map') !== 'no'; return r; }).then(r => r.ok ? r.json() : r.json().then(j => { throw new Error(j.error || r.statusText); }, () => { throw new Error(r.statusText); }))
      .then(j => { if (!['conv-harvest-rx/3', 'conv-harvest-rx/4'].includes(j.format)) throw new Error('the rules file is not of the format conv-harvest-rx/4 (or /3)'); FILE = j; })
      .catch(e => { FILE_ERR = String(e.message || e); }).then(() => { loading = null; then && then(); });
  }
  function fresh(from) {
    const a = { kind: 'rx_harvest', label: 'Prescriptions', owner: 'map', private_class: 'family', federal_class: 'national forest', reserved: false, multiplier: 1, replicates: 5 };
    if (from) { a.reserved = !!from.reserved; a.multiplier = from.multiplier || 1; a.replicates = from.replicates || 5; a.owner = CLASSES.includes(from.owner) || from.owner === 'recorded' ? from.owner : 'map';
      if (['national forest', 'other federal'].includes(from.federal_class)) a.federal_class = from.federal_class; }
    return a;
  }
  const many = a => a.owner === 'recorded' || a.owner === 'map';             // several owner classes in one run
  const shown = a => many(a) ? (a.view_class || 'family') : a.owner;          // the class whose rules the table shows
  const classOf = (a, c) => (a.rules && a.rules[c]) || (FILE && FILE.owner_classes[c]) || { rules: [], planting: {} };
  function own(a, c) {                                    // the run's own copy of a class, made at the first change
    a.rules = a.rules || {};
    if (!a.rules[c]) a.rules[c] = clone(FILE.owner_classes[c]);
    return a.rules[c];
  }
  const canon = x => JSON.stringify(x, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(q => [q, v[q]]))
    : Array.isArray(v) && v.length && v.every(s => typeof s === 'string') ? [...v].sort() : v);
  const part = r => ({ if: r.if || {}, rates: KINDS.map(k => +((r.cut_a_year_pct || {})[k] || 0)), rem: KINDS.map(k => { const m = (r.removal || {})[k]; return m && k !== 'clearcut' ? [m.share_of_basal_area, m.from || 'across', m.take || null] : null; }) });      // (a clearcut clears the stand: nothing to change in what it takes)
  function edited(r) {                                    // a rule differs from its fitted copy (a rule without one is new)
    if (!r.fitted) return 'new';
    const a = part(r), b = part({ if: r.fitted.if, cut_a_year_pct: r.fitted.cut_a_year_pct, removal: r.fitted.removal });
    return canon(a) === canon(b) ? '' : 'edited';
  }
  const PARTS = ['leading species', 'other softwoods', 'other hardwoods'];      // a tree's part in its stand (CONV C39); the sizes are the file's (removal_sizes)
  const sizeNames = () => ((FILE && FILE.removal_sizes) || {}).names || ['5 to 7 in', '7 to 9 in', '9 to 11 in', '11 to 15 in', '15 in and more'];
  const TAKE_MOST = 20;                                   // the largest number a table of which trees may hold (the engine's bound)
  const OPEN_TK = new Set();                              // the tables a person has opened: a redraw after an edit leaves them open
  const keepOpen = () => document.querySelectorAll('details.rxtable').forEach(d => d.open ? OPEN_TK.add(d.dataset.key) : OPEN_TK.delete(d.dataset.key));
  const flatTake = v => Object.fromEntries(PARTS.map(p => [p, sizeNames().map(() => v)]));
  const plantPart = p => canon(Object.fromEntries(Object.keys(p || {}).filter(b => b !== 'all').map(b => [b, p[b] ? [p[b].share_planted, p[b].species || {}] : null])));
  function changes(a, c) {                                // what a run's class changes beside its rules' own numbers: the list itself, the planting step
    const mine = a.rules && a.rules[c], f = FILE && FILE.owner_classes[c], out = [];
    if (!mine || !f) return out;
    if (allRules(mine).map(r => r.name).join('\n') !== allRules(f).map(r => r.name).join('\n')) out.push('the order or the number of the rules');
    const fac = cl => canon(Object.fromEntries(lists(cl).map(q => [q, listOf(cl, q).areas || {}])));
    if (fac(mine) !== fac(f)) out.push('the factors by place');
    if (plantPart(mine.planting) !== plantPart(f.planting)) out.push('the planting step');
    return out;
  }
  function condText(c) {
    const out = [];
    for (const f of Object.keys(c || {})) {
      const v = c[f];
      if (f === 'planted') out.push(v ? 'planted' : 'not planted');
      else if (f === 'forest_type') out.push(v.in ? 'forest type is ' + v.in.join(' or ') : 'forest type is not ' + (v.not_in || []).join(' nor '));
      else if (f === 'state') out.push(v.in ? 'in ' + v.in.join(' or ') : 'not in ' + (v.not_in || []).join(' nor '));
      else {
        const [n, u0] = SHORT[f] || [f, '']; const u = u0 ? ' ' + u0 : '', lo = v.over, hi = v.up_to, has = x => x !== undefined && x !== null;
        if (f === 'dstrb_years' || f === 'cut_years') {
          const w = f === 'dstrb_years' ? 'disturbance' : 'cutting';
          out.push(has(lo) && has(hi) ? `a ${w} over ${g(lo)} and up to ${g(hi)} years ago` : has(lo) ? `no ${w} in the last ${g(lo)} years` : `a ${w} in the last ${g(hi)} years`);
        } else out.push(has(lo) && has(hi) ? `${n} over ${g(lo)}${u} up to ${g(hi)}${u}` : has(lo) ? `${n} over ${g(lo)}${u}` : `${n} up to ${g(hi)}${u}`);
      }
    }
    return out.length ? out.join(' AND ') : 'any other stand';
  }
  function problem(a) {
    if (!OWNERS.some(o => o[0] === a.owner)) return 'choose an owner class';
    if (a.owner === 'map' && !OWNER_MAP) return 'the ownership map is not on this server: choose an owner class';
    if (!(a.multiplier > 0 && a.multiplier <= 10)) return 'the rate multiplier must be above 0 and at most 10';
    if (!(Number.isInteger(a.replicates) && a.replicates >= 1 && a.replicates <= 30)) return 'runs must be a whole number from 1 to 30';
    for (const c of Object.keys(a.rules || {})) {
      const cl = a.rules[c], names = allRules(cl).map(r => r.name || ''), types = FILE && FILE.forest_types;
      const twice = names.find((x, j) => names.indexOf(x) !== j);
      if (twice !== undefined) return `${c}: two rules have the name "${twice}"`;
      for (const q of lists(cl)) for (const [ar] of AREAS) for (const code of Object.keys((listOf(cl, q).areas || {})[ar] || {})) {
        const v = listOf(cl, q).areas[ar][code]; if (!(typeof v === 'number' && v >= 0 && v <= 10)) return `${c}, ${q}: the factor of ${code} must be from 0 to 10`;
      }
      for (const q of lists(cl)) { const rs = listOf(cl, q).rules || [], mineK = kindsOf(cl, q);
      for (let j = 0; j < rs.length; j++) {
        const r = rs[j], where = `${c}, ${q === 'all' ? '' : q + ' '}rule ${j + 1} (${r.name || ''})`;
        for (const k of KINDS) {
          const x = +((r.cut_a_year_pct || {})[k] || 0), m = (r.removal || {})[k];
          if (!(x >= 0 && x <= 100)) return `${where}: the yearly rate of ${k} must be from 0 to 100 %`;
          if (x > 0 && !mineK.includes(k)) return `${where}: ${k} is not a kind of the ${q} list`;
          if (k !== 'clearcut' && m && !(m.share_of_basal_area >= 0 && m.share_of_basal_area <= 1)) return `${where}: the share a ${k} removes must be from 0 to 100 %`;
          if (k !== 'clearcut' && x > 0 && !m) return `${where}: ${k} has a rate and needs a share to remove (0 to 100 %)`;
          if (k !== 'clearcut' && m && m.take) {
            const vs = PARTS.flatMap(p => m.take[p] || []);
            if (Object.keys(m.take).length !== PARTS.length || !PARTS.every(p => Array.isArray(m.take[p]) && m.take[p].length === sizeNames().length) || !vs.every(v => typeof v === 'number' && v >= 0 && v <= TAKE_MOST)) return `${where}: the table of which trees a ${k} takes must hold a number from 0 to ${TAKE_MOST} in every cell (three parts by ${sizeNames().length} sizes)`;
            if (!vs.some(v => v > 0)) return `${where}: the table of which trees a ${k} takes is 0 everywhere`;
          }
        }
        for (const f of COLS) { const v = (r.if || {})[f]; if (v && v.over != null && v.up_to != null && !(v.over < v.up_to)) return `${where}: the bounds on ${SHORT[f][0]} leave no stand`; }
        for (const f of ['forest_type', 'state']) {
          const v = (r.if || {})[f]; if (!v) continue;
          const list = v.in || v.not_in || [];
          if (!list.length) return `${where}: the condition on ${f === 'state' ? 'the State' : 'the forest type'} names nothing`;
          if (f === 'forest_type' && types) { const bad = list.find(x => !types.includes(x) && x !== 'unknown'); if (bad !== undefined) return `${where}: "${bad}" is not a forest-type group of the rules`; }
        }
      } }
      for (const b of Object.keys(a.rules[c].planting || {})) { const p = a.rules[c].planting[b]; if (p && !(p.share_planted >= 0 && p.share_planted <= 1)) return `${c}: the share planted (${b}) must be from 0 to 100 %`; }
    }
    return '';
  }
  function summary(a) {
    const n = Object.keys(a.rules || {}).reduce((s, c) => s + allRules(a.rules[c]).filter(r => edited(r)).length + changes(a, c).length, 0);
    return `prescriptions (rules): ${a.owner === 'recorded' ? 'recorded owners' : a.owner === 'map' ? 'owners from the map' : a.owner}${a.reserved && ['national forest', 'other federal', 'state and local'].includes(a.owner) ? ', reserved' : ''}${a.multiplier !== 1 ? ` × ${esc(String(a.multiplier))}` : ''}` +
      `${n ? `, ${n} change${n === 1 ? '' : 's'} to the rules` : ''}, ${esc(String(a.replicates))} run${a.replicates === 1 ? '' : 's'}`;
  }
  const opt = (items, sel) => items.map(([v, t]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(t)}</option>`).join('');
  function methodSelect(a, i) {
    return `<label>by</label><select data-b="method" data-i="${i}" title="how stands are chosen for cutting: the harvest survival model (smooth rates by age, trees, owner and place), or prescriptions (rules by owner class that can be read and changed)">` +
      opt([['bau_harvest', 'survival model'], ['rx_harvest', 'prescriptions (rules)']], a.kind) + '</select>';
  }
  function condEditor(r, i, j) {
    const c = r.if || {}, v = f => c[f] || {}, num = x => x === undefined || x === null ? '' : x;
    const ft = c.forest_type || {}, mode = o => o.in ? 'in' : o.not_in ? 'not_in' : '';
    const list = (name, o) => `<label>${name}</label><select data-rx="cm" data-f="${name === 'forest type' ? 'forest_type' : 'state'}" data-i="${i}" data-r="${j}">${opt([['', 'any'], ['in', 'is one of'], ['not_in', 'is none of']], mode(o))}</select>` +
      `<input type="text" class="rxlist" data-rx="cl" data-f="${name === 'forest type' ? 'forest_type' : 'state'}" data-i="${i}" data-r="${j}" value="${esc((o.in || o.not_in || []).join('; '))}" placeholder="names, separated by ;"${mode(o) ? '' : ' disabled'}>`;
    const types = FILE && FILE.forest_types, on = ft.in || ft.not_in || [];
    const ftBox = types ? `<label>forest type</label><select data-rx="cm" data-f="forest_type" data-i="${i}" data-r="${j}">${opt([['', 'any'], ['in', 'is one of'], ['not_in', 'is none of']], mode(ft))}</select>` +
      (mode(ft) ? `<span class="rxtypes">` + types.concat(on.filter(x => !types.includes(x))).map(t => `<label><input type="checkbox" data-rx="ct" data-n="${esc(t)}" data-i="${i}" data-r="${j}"${on.includes(t) ? ' checked' : ''}> ${esc(t)}</label>`).join('') + `</span>` : '') : list('forest type', ft);
    return `<div class="rxcond">` + COLS.map(f => `<span class="rxc"><label>${SHORT[f][0]}${SHORT[f][1] ? ' (' + SHORT[f][1] + ')' : ''}</label> over <input type="number" class="num" step="any" data-rx="co" data-f="${f}" data-i="${i}" data-r="${j}" value="${num(v(f).over)}">` +
        ` up to <input type="number" class="num" step="any" data-rx="cu" data-f="${f}" data-i="${i}" data-r="${j}" value="${num(v(f).up_to)}"></span>`).join('') +
      `<span class="rxc"><label>origin</label><select data-rx="cp" data-i="${i}" data-r="${j}">${opt([['', 'any'], ['1', 'planted'], ['0', 'not planted']], c.planted === true ? '1' : c.planted === false ? '0' : '')}</select></span>` +
      `<span class="rxc">${ftBox}</span>` +          // (a State condition is not offered here: the server does not yet tell the engine a stand's State)
      `<div class="muted">An empty bound is no bound. "Over" leaves the value itself out, "up to" takes it in. Years since a cutting or a disturbance: 99 where none is on record.</div></div>`;
  }
  function table(a, i) {
    if (FILE_ERR) return `<div class="baunote">The rules could not be read: ${esc(FILE_ERR)}. The run uses the rules file of the Pan checkout as it is.</div>`;
    if (!FILE) return '<div class="baunote">reading the rules…</div>';
    const c = shown(a), cl = classOf(a, c), sn = curSet(i, cl), L = listOf(cl, sn), rs = L.rules || [], ks = kindsOf(cl, sn), mine = !!(a.rules && a.rules[c]);
    const kindCell = (r, j, k) => {
      const x = +((r.cut_a_year_pct || {})[k] || 0), m = (r.removal || {})[k] || {};
      const rate = `<td><input type="number" class="num rxn" min="0" max="100" step="0.1" value="${g(x)}" data-rx="rate" data-k="${k}" data-i="${i}" data-r="${j}" title="${k}: the yearly chance of such a cutting, per cent (a stand is cut within t years with probability 1 − exp(−rate × t))">`;
      if (k === 'clearcut') return rate + `<div class="rxtake muted" title="every tree is taken; the stand starts again, planted or left to seed in (below)">clears the stand</div></td>`;
      return rate +
        `<div class="rxtake">takes <input type="number" class="num rxn" min="0" max="100" step="1" value="${m.share_of_basal_area == null ? '' : g(100 * m.share_of_basal_area)}" data-rx="share" data-k="${k}" data-i="${i}" data-r="${j}" title="${k}: per cent of the basal area of the trees of 5 in and more that is removed">%` +
        ` <select data-rx="from" data-k="${k}" data-i="${i}" data-r="${j}" title="which trees go: by size alone (from below, across, from above), or by a table of the tree's species part and size">${opt([['table', 'by species and size'], ['below', 'from below'], ['across', 'across'], ['above', 'from above']], m.take ? 'table' : (m.from || 'across'))}</select></div>` +
        (m.take ? `<details class="rxtable" data-key="${esc([c, sn, j, k].join('|'))}"${OPEN_TK.has([c, sn, j, k].join('|')) ? ' open' : ''}><summary title="How much more or less than the stand at large such trees are cut: 1 as the stand, 2 twice as much, 0 last. A tree is cut in proportion to its cell's number; all cells are scaled by one factor so that the cutting takes its per cent of the basal area (a cell cannot give more than it has). Fitted: read within the stands cut on record.">which trees</summary><div class="rxgrid" style="grid-template-columns: auto repeat(${sizeNames().length}, auto)"><span></span>${sizeNames().map(n => `<span>${esc(n.replace(' in and more', '+ in'))}</span>`).join('')}` +
          PARTS.map(p => `<span title="${esc(((FILE.removal_parts || {})[p]) || p)}">${esc(p)}</span>${(m.take[p] || []).map((v, q) => `<input type="number" class="num rxt" min="0" max="${TAKE_MOST}" step="0.05" value="${g(v)}" data-rx="tk" data-k="${k}" data-p="${esc(p)}" data-s="${q}" data-i="${i}" data-r="${j}">`).join('')}`).join('') + '</div></details>' : '') + '</td>';
    };
    const rows = rs.map((r, j) => {
      const e = edited(r), f = r.fitted || {}, h = f.held_out || {};
      const basis = f.intervals != null ? `${Math.round(f.intervals).toLocaleString()} intervals, ${g(f.any_cut_a_year_pct)} % a year (${g((f.interval_95 || [])[0])}–${g((f.interval_95 || [])[1])})` +
        (h.any_cut_a_year_pct != null ? `; held out ${g(h.any_cut_a_year_pct)} %` : '') : 'not fitted';
      return `<tr class="${e ? 'rxed' : ''}"><td>${j + 1}</td><td><b>${esc(r.name || '')}</b>${e ? ` <span class="rxtag">${e}</span>` : ''}</td>` +
        `<td class="rxif">${esc(condText(r.if))}${j === rs.length - 1 && f.the_stands_left && !Object.keys(r.if || {}).length ? `<div class="muted">the stands left: ${esc(f.the_stands_left)}</div>` : ''}` +
        ` <button class="mini" data-rx="cond" data-i="${i}" data-r="${j}">${ui.cond[i] === j ? 'done' : 'change'}</button>${ui.cond[i] === j ? condEditor(r, i, j) : ''}</td>` +
        ks.map(k => kindCell(r, j, k)).join('') + `<td class="muted rxfit">${esc(basis)}</td>` +
        `<td class="rxbtn"><button class="mini" data-rx="up" data-i="${i}" data-r="${j}" title="earlier: a stand takes the first rule it meets"${j === 0 ? ' disabled' : ''}>↑</button>` +
        `<button class="mini" data-rx="down" data-i="${i}" data-r="${j}" title="later"${j === rs.length - 1 ? ' disabled' : ''}>↓</button>` +
        `${e === 'edited' ? `<button class="mini" data-rx="undo" data-i="${i}" data-r="${j}" title="back to the fitted rule">fitted</button>` : ''}` +
        `<button class="mini" data-rx="del" data-i="${i}" data-r="${j}" title="remove this rule">×</button></td></tr>`;
    }).join('');
    const pl = cl.planting || {}, pin = b => { const p = pl[b]; return `<label>${b}</label><input type="number" class="num rxn" min="0" max="100" step="1" value="${p ? g(100 * p.share_planted) : ''}" data-rx="plant" data-f="${b}" data-i="${i}" title="per cent of the clearcut stands that are planted"${p ? '' : ' placeholder="none"'}>%` +
      (p && p.species ? ` <span class="muted">(${Object.keys(p.species).sort((x, y) => p.species[y] - p.species[x]).slice(0, 3).map(s => `${({ 131: 'loblolly', 111: 'slash', 121: 'longleaf', 110: 'shortleaf', 107: 'sand pine' })[s] || 'FIA ' + s} ${Math.round(100 * p.species[s])} %`).join(', ')})</span>` : ''); };
    const last = rs.length && Object.keys(rs[rs.length - 1].if || {}).length ? '<div class="rxwarn">The last rule has conditions: a stand that meets no rule of this list is not cut by it.</div>' : '';
    const tabs = lists(cl).length > 1 ? lists(cl).map(q => `<button class="mini rxset${q === sn ? ' on' : ''}" data-rx="set" data-s="${q}" data-i="${i}" title="${q === 'harvest' ? 'the rules for a clearcut' : 'the rules for thinning, partial and other cuts'}">${q} (${(listOf(cl, q).rules || []).length})</button>`).join('') : '';
    const fit = (L.fitted || {}).areas || {}, ar = L.areas || {};
    const facRow = ([name, label]) => {
      const t = ar[name]; if (!t) return '';
      const codes = Object.keys(t).sort((x, y) => name === 'site_class' ? (+x || 99) - (+y || 99) : x.localeCompare(y)), vals = codes.map(q => +t[q]), nEd = codes.filter(q => fit[name] && +fit[name][q] !== +t[q]).length;
      const head = `<b>× by ${label}</b> <span class="muted">${codes.length} areas, ${g(Math.min(...vals))} to ${g(Math.max(...vals))}${nEd ? ` · <b>${nEd} changed</b>` : ''}</span>`;
      if (name === 'l4' && !ui.fac[i]) return `<div class="rxfac" data-area="${name}">${head} <button class="mini" data-rx="facshow" data-i="${i}">show</button></div>`;
      return `<div class="rxfac" data-area="${name}">${head}${name === 'l4' ? ` <button class="mini" data-rx="facshow" data-i="${i}">hide</button>` : ''}<div class="rxfacs">` +
        codes.map(q => `<label class="rxf${fit[name] && +fit[name][q] !== +t[q] ? ' rxed' : ''}" title="${esc(q)}: this list's yearly chances are multiplied by this number for a stand in this area">${esc(name === 'l4' ? q.split('.').pop() : q)} <input type="number" class="num rxn" min="0" max="10" step="0.01" value="${g(+t[q])}" data-rx="fac" data-a="${name}" data-c="${esc(q)}" data-i="${i}"></label>`).join('') + `</div></div>`;
    };
    const facEd = AREAS.some(([name]) => ar[name] && fit[name] && canon(ar[name]) !== canon(fit[name]));
    const facs = cl.sets ? `<div class="rxfacbox"><span class="muted">The ${esc(sn)} chances above are for a place as the rules' average; a stand's own are multiplied by the factor of its site class and of its ecoregion (an area not listed: 1).</span>${facEd ? ` <button class="mini" data-rx="facundo" data-i="${i}" title="back to the fitted factors of this list">fitted factors</button>` : ''}${AREAS.map(facRow).join('')}</div>` : '';
    return `<div class="rxbox">
      <div class="rxhead"><b>Rules of ${esc(c)}</b> ${tabs}${many(a) ? ` <select data-rx="view" data-i="${i}" title="the owner class whose rules are shown. A stand whose owner is not known (no owner data on the map, tribal land) takes the rules of 'owner not known'">${opt(OWNERS.slice(0, NCLASS), c)}</select>` : ''}
        <span class="muted">a stand takes the <b>first</b> rule it meets${cl.sets ? ' in each list' : ''} · per kind: the yearly chance of a cutting (%), and what the cutting takes${mine ? ' · <b>changed for this run</b>' : ' · as fitted'}</span>
        <span class="sp"></span><button class="mini" data-rx="add" data-i="${i}">+ rule</button>${mine ? `<button class="mini" data-rx="reset" data-i="${i}" title="drop this run's changes to this owner class">back to the fitted rules</button>` : ''}</div>
      <table class="rxtab"><tr><th>#</th><th>rule</th><th>if the stand is</th>${ks.map(k => `<th>${k}<br><span class="muted">chance a year, %</span></th>`).join('')}<th>fitted on</th><th></th></tr>${rows}</table>${last}${facs}
      <div class="rxplant"><b>After a clearcut, planted:</b> ${pin('softwood before')} ${pin('hardwood before')} <span class="muted">· ${FILE.planting_defaults.trees_per_acre} trees an acre at ${FILE.planting_defaults.survival_percent} % survival (assumed)</span></div>
      <div class="muted">Fitted to FIA remeasurements (${esc(REGION[FILE.region] || FILE.region)}). Owner classes of private land from the Forest Service's ownership map (circa ${esc(String(FILE.owner_raster))}). A run of the fitted rules removes about 0.72 of the volume FIA reports as cut in Florida and 0.78 in Georgia; "× rate" scales every rate.</div></div>`;
  }
  function row(a, i) {
    load(() => window.renderActions && window.renderActions());
    return `<span class="tag harvest" title="Stands are cut by rules read from the forest inventory: per owner class an ordered list for the harvest and one for thinning, a stand takes the first rule it meets in each">Prescriptions</span>
      ${methodSelect(a, i)}
      <label>owner</label><select data-b="owner" data-i="${i}" title="the owner class whose rules apply. 'From the ownership map' reads each selected stand's class (family, corporate, timber investment, federal, state and local) from the Forest Service's ownership maps (about 2022; timber investment: corporate land that was a TIMO's or a REIT's about 2017); a drawn area takes the class of most of its forest. 'As recorded' takes each inventory plot's own owner (private land as the class beside it), which is the owner of the plot the vegetation was taken from, not of this place.">${opt(OWNERS, a.owner)}</select>
      ${a.owner === 'recorded' ? `<label>private is</label><select data-b="private_class" data-i="${i}">${opt(OWNERS.slice(0, 3), a.private_class || 'family')}</select>` : ''}
      ${a.owner === 'map' ? `<label>federal is</label><select data-b="federal_class" data-i="${i}" title="the map knows federal land as one class: which federal rules apply">${opt([['national forest', 'national forest'], ['other federal', 'other federal']], a.federal_class || 'national forest')}</select>` : ''}
      ${['national forest', 'other federal', 'state and local'].includes(a.owner) ? `<label title="reserved land: withdrawn by law from timber production; not cut"><input type="checkbox" data-b="reserved" data-i="${i}"${a.reserved ? ' checked' : ''}> reserved</label>` : ''}
      <label>× rate</label><input type="number" class="num" min="0.1" max="10" step="0.1" value="${esc(String(a.multiplier))}" data-b="multiplier" data-i="${i}" title="multiply every rate (1 = as in the rules)">
      <label>runs</label><input type="number" class="num" min="1" max="30" step="1" value="${esc(String(a.replicates))}" data-b="replicates" data-i="${i}" title="which stand is cut is drawn at random: the result is the mean of this many runs">
      <button class="mini" data-rx="toggle" data-i="${i}">${ui.open[i] ? 'hide the rules' : 'show / change the rules'}</button>
      <button class="rm" data-rm="${i}" title="remove">×</button>
      <div class="baunote">Experimental. At the start of every cycle each stand takes the first rule it meets in each list of its owner class (harvest, thinning) and is cut, or not, at those rules' yearly rates times the factors of its site class and ecoregion; a clearcut stand is planted or left to seed in as the inventory records for such stands.</div>
      ${a.owner === 'map' && !OWNER_MAP ? '<div class="rxwarn">The ownership map is not on this server: choose an owner class.</div>' : ''}
      ${ui.open[i] ? table(a, i) : ''}`;
  }
  function bind(host, plan, render) {
    host.querySelectorAll('[data-rx]').forEach(inp => {
      const what = inp.dataset.rx, i = +inp.dataset.i, j = +inp.dataset.r, a = plan.actions[i];
      if (!a || a.kind !== 'rx_harvest') return;
      const c = shown(a), sn = curSet(i, classOf(a, c)), mineL = () => listOf(own(a, c), sn), rule = () => mineL().rules[j];
      const act = {
        toggle: () => { ui.open[i] = !ui.open[i]; }, view: () => { a.view_class = inp.value; delete ui.cond[i]; },
        set: () => { ui.set[i] = inp.dataset.s; delete ui.cond[i]; }, facshow: () => { ui.fac[i] = !ui.fac[i]; },
        fac: () => { const L = mineL(), ar = inp.dataset.a; L.areas = L.areas || {}; L.areas[ar] = L.areas[ar] || {}; L.areas[ar][inp.dataset.c] = inp.value === '' ? 1 : +inp.value; },
        facundo: () => { const L = mineL(); if (L.fitted && L.fitted.areas) L.areas = clone(L.fitted.areas); },
        cond: () => { ui.cond[i] = ui.cond[i] === j ? undefined : j; },
        add: () => { const rs = mineL().rules; rs.splice(Math.max(rs.length - 1, 0), 0, { name: (() => { let n = rs.length + 1; while (rs.some(r => r.name === 'new ' + n)) n++; return 'new ' + n; })(), if: { stand_age: { over: 0 } }, cut_a_year_pct: Object.fromEntries(KINDS.map(k => [k, 0])), removal: Object.fromEntries(KINDS.map(k => [k, { share_of_basal_area: k === 'clearcut' ? 1 : 0.4, from: k === 'clearcut' ? 'across' : 'below' }])), source: 'edited' }); ui.cond[i] = rs.length - 2; },
        reset: () => { delete a.rules[c]; if (!Object.keys(a.rules).length) delete a.rules; delete ui.cond[i]; },
        up: () => { const rs = mineL().rules; [rs[j - 1], rs[j]] = [rs[j], rs[j - 1]]; delete ui.cond[i]; }, down: () => { const rs = mineL().rules; [rs[j + 1], rs[j]] = [rs[j], rs[j + 1]]; delete ui.cond[i]; },
        del: () => { mineL().rules.splice(j, 1); delete ui.cond[i]; },
        undo: () => { const r = rule(), f = r.fitted; r.if = clone(f.if || {}); r.cut_a_year_pct = clone(f.cut_a_year_pct); r.removal = clone(f.removal); r.source = 'fitted'; },
        rate: () => { const r = rule(); r.cut_a_year_pct[inp.dataset.k] = inp.value === '' ? 0 : +inp.value; r.source = edited(r) ? 'edited' : 'fitted'; },
        share: () => { const r = rule(), k = inp.dataset.k; r.removal = r.removal || {}; if (inp.value === '') r.removal[k] = null; else r.removal[k] = Object.assign({ from: k === 'clearcut' ? 'across' : 'below' }, r.removal[k] || {}, { share_of_basal_area: +inp.value / 100 }); r.source = edited(r) ? 'edited' : 'fitted'; },
        from: () => { const r = rule(), k = inp.dataset.k; r.removal = r.removal || {}; const m = r.removal[k] = Object.assign({ share_of_basal_area: k === 'clearcut' ? 1 : 0.4, from: 'across' }, r.removal[k] || {});
                      if (inp.value === 'table') { const f = ((r.fitted || {}).removal || {})[k]; m.take = f && f.take ? clone(f.take) : flatTake(1); if (f && f.take && f.from) m.from = f.from; }      // the fitted table back (and its direction, which a table overrides), or every tree alike to start from
                      else { delete m.take; m.from = inp.value; }
                      r.source = edited(r) ? 'edited' : 'fitted'; },
        tk: () => { const r = rule(), m = (r.removal || {})[inp.dataset.k]; if (!m || !m.take) return; m.take[inp.dataset.p][+inp.dataset.s] = inp.value === '' ? 0 : +inp.value; r.source = edited(r) ? 'edited' : 'fitted'; },
        co: () => bound(rule(), inp.dataset.f, 'over', inp.value), cu: () => bound(rule(), inp.dataset.f, 'up_to', inp.value),
        cp: () => { const r = rule(); r.if = r.if || {}; if (inp.value === '') delete r.if.planted; else r.if.planted = inp.value === '1'; },
        cm: () => { const r = rule(), f = inp.dataset.f; r.if = r.if || {}; const old = r.if[f] || {}, names = old.in || old.not_in || []; if (inp.value === '') delete r.if[f]; else r.if[f] = { [inp.value]: names }; },
        ct: () => { const r = rule(), o = r.if.forest_type || { in: [] }, m = o.in ? 'in' : 'not_in', n = inp.dataset.n; r.if.forest_type = { [m]: inp.checked ? (o[m] || []).filter(x => x !== n).concat([n]) : (o[m] || []).filter(x => x !== n) }; r.source = edited(r) ? 'edited' : 'fitted'; },
        cl: () => { const r = rule(), f = inp.dataset.f, o = r.if[f] || {}, m = o.in ? 'in' : 'not_in'; r.if[f] = { [m]: inp.value.split(';').map(s => s.trim()).filter(Boolean) }; },
        plant: () => { const p = own(a, c); p.planting = p.planting || {}; const b = inp.dataset.f; if (inp.value === '') p.planting[b] = null; else p.planting[b] = Object.assign({ species: (FILE.owner_classes[c].planting[b] || FILE.owner_classes[c].planting.all || { species: { 131: 1 } }).species }, p.planting[b] || {}, { share_planted: +inp.value / 100 }); },
      }[what];
      if (!act) return;
      const isBtn = inp.tagName === 'BUTTON';
      inp.addEventListener(isBtn ? 'click' : 'change', () => { if (!FILE && !isBtn) return; keepOpen(); act(); render(); });
    });
  }
  function bound(r, f, side, value) {
    r.if = r.if || {}; const c = Object.assign({}, r.if[f] || {});
    if (value === '') delete c[side]; else c[side] = +value;
    if (Object.keys(c).length) r.if[f] = c; else delete r.if[f];
    r.source = edited(r) ? 'edited' : 'fitted';
  }
  function resultHTML(b) {
    const n = b.replicates || 1, area = b.area_acres || 0, P = b.period || 1, ks = b.kinds || KINDS;
    const f = x => x >= 100 ? Math.round(x).toLocaleString() : String(Math.round(x * 10) / 10);
    const cell = (c, k) => f(c.acres[k] || 0) + (n > 1 ? ` <span class="muted">(${f(c.acres_min[k] || 0)}–${f(c.acres_max[k] || 0)})</span>` : '');
    const rows = b.cycles.map(c => {
      const total = ks.reduce((s, k) => s + (c.acres[k] || 0), 0);
      return `<tr><td>+${c.cycle * P} to ${(c.cycle + 1) * P} yr</td>${ks.map(k => `<td>${cell(c, k)}</td>`).join('')}<td>${area > 0 ? (100 * total / area / P).toFixed(2) + ' %' : '–'}</td></tr>`;
    }).join('');
    const s = b.settings || {}, m = b.model || {}, at = b.acres_by_rule_at_start || {}, cut = b.cut_by_rule || {}, yrs = b.cycles.length * P;
    const names = Object.keys(at).sort((x, y) => at[y] - at[x]);
    const byRule = names.length ? `<table class="bautab"><tr><th>rule</th><th title="the acres whose stands met this rule when the run began">acres in it at the start</th><th title="the acres this rule cut, whatever rule the stand met at the start: stands move between rules as they grow, are cut and are planted">acres it cut over ${yrs} yr${n > 1 ? ' (mean)' : ''}</th></tr>` +
      names.map(r => `<tr><td>${esc(r)}</td><td>${f(at[r])}</td><td>${cut[r] ? f(cut[r].acres) : '0'}</td></tr>`).join('') +
      Object.keys(cut).filter(r => !(r in at)).map(r => `<tr><td>${esc(r)} <span class="muted">(no stand in it at the start)</span></td><td>–</td><td>${f(cut[r].acres)}</td></tr>`).join('') + '</table>' : '';
    const ch = m.changed || {};
    const ef = m.edited_factors || {};
    const ed = [...new Set(Object.keys(m.edited || {}).concat(Object.keys(ch), Object.keys(ef)))].map(c => `${c}: ${(m.edited && m.edited[c] || []).concat(ch[c] || [], (ef[c] || []).map(q => 'the factors of ' + q)).join(', ')}`).join('; ');
    return `<b>Harvest prescriptions (experimental)</b>: acres cut per cycle${n > 1 ? `, mean of ${n} runs (least–most)` : ', one run'}
      <table class="bautab"><tr><th>years</th>${ks.map(k => `<th>${esc(k)}</th>`).join('')}<th>area cut per year</th></tr>${rows}</table>${byRule}
      <div class="muted">of ${f(area)} simulated acres · owner: ${s.owner === 'map' ? 'from the ownership map' + (Object.keys(b.acres_by_owner || {}).length ? ' (' + Object.keys(b.acres_by_owner).sort((x, y) => b.acres_by_owner[y] - b.acres_by_owner[x]).map(o => `${esc(o)} ${f(b.acres_by_owner[o])} ac`).join(', ') + ')' : '') : esc(String(s.owner))}${s.owner === 'recorded' ? ` (private as ${esc(String(s.private_class))})` : ''}${s.reserved === true ? ', reserved' : ''}${s.multiplier && s.multiplier !== 1 ? ` × ${s.multiplier}` : ''}
        · rules of ${esc(String(REGION[m.region] || m.region || ''))}${ed ? ` · <b>changed for this run</b>: ${esc(ed)}` : ' · as fitted'}</div>`;
  }
  return { fresh, row, bind, problem, summary, resultHTML, methodSelect, condText, edited, changes, lists, listOf, ensure: then => load(then), _state: () => ({ FILE, FILE_ERR, OWNER_MAP }) };
})();
