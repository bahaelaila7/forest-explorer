'use strict';
/* Pan engine family support: engine selector, parameter-set panel, harvest action,
   scenario engine tags, request building, labels.
   Loaded BEFORE app.js; everything here touches app.js globals (el, fmt, setStatus, plan,
   scenarios, renderActions ...) only at call time. */

const PAN = {
  meta: null,                       // /api/meta .pan
  engines: [{ id: 'fvs', label: 'FVSjl', plugin: null, climate: false, enabled: true }],
  engine: 'fvs',
  paramsByPlugin: {},               // plugin -> info (null/absent = default not loaded yet)
  store: {},                        // params_id -> info (incl. yaml text) for bundle export
  climate: null,                    // climate object, null = default
  pending: null,                    // mismatching upload awaiting engine switch
  samples: null,                    // /api/pan/samples (cached promise result)
  samplesP: null,
  fvsSpl: [],                       // FVS species codes for the datalist
};

const PanUI = (() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = o => (o == null ? o : JSON.parse(JSON.stringify(o)));
  const FVS_DETAIL = 'Julia port of the USDA Forest Service Forest Vegetation Simulator (FVS, Southern variant; Dixon 2002, Essential FVS) — tree-list growth and yield.';
  const engineById = id => PAN.engines.find(e => e.id === id);
  const engineDetail = id => { const e = engineById(id); return id === 'fvs' || id === 'fvsjl' || !e ? FVS_DETAIL : (e.detail || ''); };
  function updateEngineInfo() {
    const t = el('engineText'), sel = el('engine'); if (!t) return;
    const d = engineDetail(PAN.engine);
    t.textContent = d;
    if (sel) sel.title = (engineLabel() + ': ' + d).slice(0, 600);
    el('engineHelp').hidden = !d;
  }
  const isPanId = id => !!id && id !== 'fvs' && id !== 'fvsjl';
  const isPan = () => isPanId(PAN.engine);
  const plugin = () => { const e = engineById(PAN.engine); return e ? e.plugin : null; };
  const curParams = () => { const pl = plugin(); return pl ? (PAN.paramsByPlugin[pl] || null) : null; };
  const engineLabel = (id = PAN.engine) => { const e = engineById(id); return e ? e.label : (id === 'fvs' ? 'FVSjl' : id); };
  const shortLabel = (id = PAN.engine) => engineLabel(id).replace(/^Pan · /, '').replace(/ \(.*\)$/, '');      // "HBAD4P", "PnET", "FVSjl"
  const engineShort = id => ({ fvs: 'FVS', fvsjl: 'FVS', 'pan-biomass': 'BS', 'pan-pnet': 'PnET', 'pan-hbad': 'HBAD1', 'pan-hbad2': 'HBAD2', 'pan-hbad3p': 'HBAD3P', 'pan-hbad4p': 'HBAD4P' }[id] || id || 'FVS');

  async function getJSON(url) {
    const r = await fetch(url);
    const d = await r.json().catch(() => ({ error: 'bad response (' + r.status + ')' }));
    if (!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
    return d;
  }

  /* ---------------- init / engine selector ---------------- */
  function init(meta) {
    PAN.meta = meta.pan || { available: false, engines: [], message: 'This backend has no Pan engines.' };
    const avail = !!PAN.meta.available;
    const list = meta.fvs === false ? [] : [{ id: 'fvs', label: 'FVSjl', plugin: null, climate: false, enabled: true, detail: FVS_DETAIL }];      // (false: the page runs without a server)
    (PAN.meta.engines || []).forEach(e => list.push({ ...e, enabled: avail && !e.coming }));
    PAN.engines = list; if (list.length && !list.some(e => e.id === PAN.engine)) PAN.engine = (list.find(e => e.enabled) || list[0]).id;
    const sel = el('engine');
    sel.innerHTML = list.map(e => `<option value="${esc(e.id)}"${e.enabled ? '' : ' disabled'}
      title="${esc(e.coming ? 'Not available yet: not in Pan' : e.enabled ? e.label : (PAN.meta.message || 'Pan engines are unavailable on this backend'))}">${esc(e.label)}${e.id === 'pan-hbad4p' ? ' — new' : ''}${e.enabled || e.coming ? '' : ' (unavailable)'}</option>`).join('');
    sel.value = PAN.engine;
    sel.onchange = () => setEngine(sel.value);
    el('addHarvest').onclick = addHarvest;
    el('addBau').onclick = addBau;
    el('panUpload').onclick = () => el('panFile').click();
    el('panFile').onchange = onFile;
    el('panDefault').onclick = () => loadDefault(plugin(), true);
    el('panSamples').onchange = onSample;
    if (avail) loadSamples().then(fillSampleSelects).catch(() => { });
    renderPanBar();
    refreshLabels();
    updateEngineInfo(); if (avail && isPan() && !curParams()) loadDefault(plugin(), false);      // (a page whose first engine is one of Pan's)
  }

  function setEngine(id, quiet) {
    const e = engineById(id); if (!e || !e.enabled) return false;
    PAN.engine = id;
    el('engine').value = id;
    PAN.pending = null;
    renderPanBar();
    if (isPan() && !curParams()) loadDefault(plugin(), false);
    if (typeof renderActions === 'function') renderActions();
    refreshSpecies();
    refreshLabels();
    updateSubline(); updateEngineInfo();
    if (!quiet) setStatus('engine: ' + engineLabel());
    return true;
  }

  function renderPanBar() {
    const pan = isPan(), e = engineById(PAN.engine);
    el('planpanel').classList.toggle('pan', pan);
    el('panParams').hidden = !pan;
    el('climateBtn').hidden = !(pan && e && e.climate);
    if (typeof ClimateUI !== 'undefined') ClimateUI.renderSummary();
    if (el('landscapeGrp')) el('landscapeGrp').hidden = pan || !currentAoiGeom;
    if (!pan) return;
    renderParamsInfo();
    fillSampleSelects();
  }

  // compact region summary: states and L3s as short lists; long lists (eco cells) as a count with the list in a tooltip
  function regionText(r) {
    if (r == null || r === '') return '';
    if (typeof r !== 'object') return String(r);
    const lab = { states: 'states', l3: 'EPA L3', eco_cells: 'eco cells' };
    return Object.entries(r).map(([k, v]) => {
      const name = lab[k] || k;
      if (Array.isArray(v)) return v.length > 8 ? `${v.length} ${name}` : `${name} ${v.join(', ')}`;
      return `${name}: ${typeof v === 'object' ? JSON.stringify(v) : v}`;
    }).join(' · ');
  }

  function renderParamsInfo() {
    const host = el('panParamsInfo'), p = curParams(), pl = plugin();
    if (!p) { host.innerHTML = `<span class="dim">Parameter set (${esc(pl)}): loading default…</span>`; return; }
    const warn = (p.warnings || []);
    host.innerHTML =
      `<b title="${esc(p.description || '')}">${esc(p.name || p.params_id)}</b>
       <span class="dim">· ${esc(p.plugin)}${p.isDefault ? ' · default set' : ' · uploaded'} · ${p.n_species != null ? esc(p.n_species) : '?'} species
       · ${p.n_ecos != null ? esc(p.n_ecos) : '?'} ecoregions${p.region ? ' · region ' + esc(regionText(p.region)) : ''}</span>
       ${p.description ? `<div class="dim">${esc(p.description)}</div>` : ''}
       ${(p.species || []).length ? `<details><summary>species (${p.species.length})</summary><div>${p.species.map(esc).join(', ')}</div></details>` : ''}
       ${warn.length ? `<details open><summary style="color:var(--warn)">${warn.length} note${warn.length === 1 ? '' : 's'} on this file</summary><ul>${warn.map(w => li(Messages.read(w))).join('')}</ul></details>` : ''}`;
  }

  function panMsg(kind, text, btn, original) {            // original: an error's own words, kept in the tooltip
    const m = el('panMsg');
    m.className = 'panmsg ' + (kind || '');
    m.textContent = text || ''; m.title = original || '';
    if (btn) {
      const b = document.createElement('button'); b.className = 'mini'; b.textContent = btn.text; b.onclick = btn.fn;
      m.appendChild(b);
    }
  }

  /* ---------------- parameter sets ---------------- */
  async function postYaml(text) {
    const r = await fetch('/api/pan/params', { method: 'POST', headers: { 'Content-Type': 'text/yaml' }, body: text });
    const d = await r.json().catch(() => ({ error: 'bad response (' + r.status + ')' }));
    if (!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
    const info = { ...d, yaml: text, isDefault: false };
    PAN.store[d.params_id] = info;
    return info;
  }

  function accept(info) {
    PAN.paramsByPlugin[info.plugin] = info;
    PAN.pending = null;
    renderParamsInfo(); refreshSpecies();
    const w = (info.warnings || []).length;
    panMsg(w ? 'warn' : 'ok', `Loaded “${info.name || info.params_id}”${w ? ` with ${w} warning${w === 1 ? '' : 's'}` : ''}.`);
    setStatus(`parameter set “${info.name || info.params_id}” (${info.plugin}) loaded`);
  }

  async function submitYaml(text) {
    panMsg('', 'uploading parameter set…');
    let info;
    try { info = await postYaml(text); }
    catch (err) { const e = Messages.error(err.message, 'parameter file'); panMsg('err', 'The parameter file was not taken. ' + e.text, null, e.original); setStatus('The parameter file was not taken: see the plan panel'); return; }
    if (info.plugin !== plugin()) {
      PAN.pending = info;
      const target = PAN.engines.find(e => e.plugin === info.plugin && e.enabled);
      panMsg('err', `This file is a “${info.plugin}” parameter set but ${engineLabel()} needs “${plugin()}”. It was not applied.`,
        target ? { text: 'Switch engine to ' + target.label, fn: () => { const pend = PAN.pending; if (setEngine(target.id, true) && pend) accept(pend); } } : null);
      return;
    }
    accept(info);
  }

  async function onFile(e) {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    if (f.size > 20e6) { panMsg('err', 'File too large for a parameter set (>20 MB).'); return; }
    submitYaml(await f.text());
  }

  async function loadDefault(pl, announce) {
    if (!pl) return;
    try {
      const d = await getJSON('/api/pan/default_params?plugin=' + encodeURIComponent(pl));
      const info = { ...d, yaml: null, isDefault: true };
      const have = PAN.paramsByPlugin[pl];
      if (!announce && have && !have.isDefault) return;     // an uploaded set arrived meanwhile: keep it
      PAN.paramsByPlugin[pl] = info;
      if (plugin() === pl) { renderParamsInfo(); refreshSpecies(); }
      if (announce) panMsg('ok', `Using the default ${pl} parameter set.`);
    } catch (err) {
      if (plugin() === pl) { PAN.paramsByPlugin[pl] = { isDefault: true, name: 'default (unavailable)', plugin: pl, warnings: [err.message] }; renderParamsInfo(); }
      const e = Messages.error(err.message, 'default parameters'); panMsg('err', 'The default parameter set could not be loaded. ' + e.text, null, e.original);
    }
  }

  function loadSamples() {
    if (!PAN.samplesP) PAN.samplesP = getJSON('/api/pan/samples').then(d => (PAN.samples = d)).catch(err => { PAN.samplesP = null; throw err; });
    return PAN.samplesP;
  }
  function fillSampleSelects() {
    const d = PAN.samples; if (!d) return;
    const pl = plugin(), s = el('panSamples');
    if (s) {
      const items = (d.params || []).filter(p => p.plugin === pl);
      s.innerHTML = `<option value="">Samples… (${items.length})</option>` +
        items.map(p => `<option value="${esc(p.file)}" title="${esc(p.description || '')}">${esc(p.name || p.id)}</option>`).join('');
      s.disabled = !items.length;
    }
    if (typeof BundleUI !== 'undefined') BundleUI.fillSamples(d);
  }
  async function onSample() {
    const s = el('panSamples'), file = s.value; if (!file) return;
    s.value = '';
    try {
      const r = await fetch('/api/pan/sample?file=' + encodeURIComponent(file));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      submitYaml(await r.text());
    } catch (err) { const e = Messages.error(err.message, 'sample'); panMsg('err', 'The sample could not be loaded. ' + e.text, null, e.original); }
  }

  /* The species of the engine in use: the parameter set's (Pan), else the FVS codes. A species field is a dropdown checklist of them
     (2026-12-21); its value stays the plan's text: "all", or codes with commas between. A code of the plan that this list does not hold is kept,
     ticked and marked, so that changing the engine loses nothing. */
  function speciesList() { const p = isPan() ? curParams() : null; return ((p && p.species && p.species.length) ? p.species : PAN.fvsSpl) || []; }
  const spCodes = v => String(v == null ? '' : v).split(',').map(s => s.trim()).filter(Boolean);
  /* a code's name, beside it in the list: FIA's common name of the PLANTS symbol (species_names.js), the parameter sets' pooled keys by their
     start (_S softwoods, _H hardwoods, _GRP_n a FIA species group), and FVS's two-letter codes where FVSjl is the engine. '' where none is known. */
  const FVS_NAMES = { DF: 'Douglas-fir', PP: 'ponderosa pine', LP: 'lodgepole pine', ES: 'Engelmann spruce', AF: 'subalpine fir', WL: 'western larch', GF: 'grand fir', WP: 'western white pine',
                      WH: 'western hemlock', RC: 'western redcedar', WF: 'white fir', JU: 'juniper', PI: 'pinyon pine', AS: 'quaking aspen', LM: 'limber pine' };
  function spName(c) {
    const names = typeof SPECIES_NAMES !== 'undefined' ? SPECIES_NAMES : {}; c = String(c);
    if (!isPan()) return FVS_NAMES[c] || '';
    if (/^_GRP_\d+/.test(c)) return `species group ${c.match(/\d+/)[0]}, pooled`;
    return names[c] || (/^_S/.test(c) ? 'other softwoods, pooled' : /^_H/.test(c) ? 'other hardwoods, pooled' : '');
  }
  const spAll = v => { const c = spCodes(v); return !c.length || (c.length === 1 && c[0].toLowerCase() === 'all'); };
  function spText(v, all) { const c = spCodes(v); return all && spAll(v) ? 'all species' : !c.length ? 'choose…' : c.length <= 3 ? c.join(', ') : c.length + ' species'; }
  /* attrs: the field's own attributes (data-i and data-h or data-f); all: "all species" is a choice (which trees are cut), not where trees are planted */
  function speciesPick(value, attrs, label, all) {
    const list = speciesList(), chosen = all && spAll(value) ? [] : spCodes(value), extra = chosen.filter(c => !list.includes(c));
    const item = (c, on, note = '') => `<label class="spdd-i"><input type="checkbox" value="${esc(c)}"${on ? ' checked' : ''}><span class="spdd-c">${esc(c)}</span>${spName(c) ? `<span class="spdd-n">${esc(spName(c))}</span>` : ''}${note}</label>`;
    return `<details class="spdd" ${attrs} data-v="${esc(all && spAll(value) ? 'all' : chosen.join(','))}" data-all="${all ? 1 : 0}"><summary aria-label="${label}" title="${label}${chosen.length ? ': ' + esc(chosen.map(c => spName(c) || c).join(', ')) : ''}">${esc(spText(value, all))}</summary>
      <div class="spdd-list">${all ? `<label class="spdd-i spdd-all"><input type="checkbox" data-spall${spAll(value) ? ' checked' : ''}>all species</label>` : ''}${list.map(c => item(c, chosen.includes(c))).join('')}${extra.map(c => item(c, true, ' <span class="dim">(not in this list)</span>')).join('')}</div></details>`;
  }
  /* the checklists of `host`: a tick sets the field's value (data-v) and its text, then the change goes on to the field's own handler */
  function bindSpeciesPicks(host) {
    host.querySelectorAll('details.spdd').forEach(d => {
      const list = d.querySelector('.spdd-list'), all = d.dataset.all === '1', boxes = () => [...list.querySelectorAll('input[value]')], every = list.querySelector('[data-spall]');
      list.addEventListener('change', e => {
        if (e.target === every) { if (every.checked) boxes().forEach(b => { b.checked = false; }); }
        const on = boxes().filter(b => b.checked).map(b => b.value);
        if (all) every.checked = on.length === 0;
        d.dataset.v = on.length ? on.join(',') : (all ? 'all' : ''); d.querySelector('summary').textContent = spText(d.dataset.v, all);
      });
      d.querySelector('summary').addEventListener('click', e => {      // the list is placed before it shows (shown first, it stood under the field for a moment, past the window's edge)
        e.preventDefault(); const open = !d.open; document.querySelectorAll('details.spdd[open]').forEach(o => { o.open = false; });
        if (open) { placePick(d); d.open = true; }
      });
    });
  }
  /* the list of an open checklist, where there is room: under its field, else over it; false where the field is out of sight */
  function placePick(d) {
    const list = d.querySelector('.spdd-list'), r = d.querySelector('summary').getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight || r.width === 0) return false;
    const below = innerHeight - r.bottom - 8, above = r.top - 8, up = below < 170 && above > below;
    list.style.maxHeight = Math.max(90, Math.min(300, up ? above : below)) + 'px'; list.style.left = Math.max(4, Math.min(r.left, innerWidth - 350)) + 'px';
    if (up) { list.style.top = 'auto'; list.style.bottom = (innerHeight - r.top + 2) + 'px'; } else { list.style.bottom = 'auto'; list.style.top = (r.bottom + 2) + 'px'; }
    return true;
  }
  const shutPicks = e => document.querySelectorAll('details.spdd[open]').forEach(d => { if (!e || !d.contains(e.target)) d.open = false; });
  document.addEventListener('click', shutPicks); document.addEventListener('keydown', e => { if (e.key === 'Escape') shutPicks(); });
  /* the panel behind is scrolled: the list follows its field, and closes when the field is out of sight */
  document.addEventListener('scroll', e => { if (e.target instanceof Element && e.target.closest('.spdd-list')) return; document.querySelectorAll('details.spdd[open]').forEach(d => { if (!placePick(d)) d.open = false; }); }, true);
  window.addEventListener('resize', () => shutPicks());
  function refreshSpecies() {
    const dl = el('splist'); if (dl) dl.innerHTML = speciesList().map(s => `<option value="${esc(s)}">`).join('');
    if (document.querySelector('details.spdd') && typeof renderActions === 'function') renderActions();      // the checklists hold the species of the engine in use
  }

  /* ---------------- scenario <-> UI state ---------------- */
  function snapshot() {
    const pl = plugin(), p = curParams();
    let params = null;
    if (pl) params = (p && !p.isDefault) ? { id: p.params_id, name: p.name, plugin: p.plugin }
                                         : { id: null, name: (p && p.name) || 'default', plugin: pl, isDefault: true };
    const e = engineById(PAN.engine);
    return { engine: PAN.engine, params, climate: (e && e.climate && PAN.climate) ? clone(PAN.climate) : null };
  }
  // header subline names the ACTIVE engine (it used to stay on the first entry of /api/meta engines)
  function updateSubline() {
    const sub = el('subline');
    if (sub) sub.textContent = sub.textContent.replace(/engine: .*$/, 'engine: ' + engineLabel());
  }

  function restore(s) {
    const eng = s.engine && engineById(s.engine) ? s.engine : PAN.engines[0].id;
    PAN.engine = eng; el('engine').value = eng; updateSubline(); updateEngineInfo();
    PAN.climate = s.climate ? clone(s.climate) : null;
    const pr = s.params;
    if (pr && pr.plugin) {
      if (pr.id && PAN.store[pr.id]) PAN.paramsByPlugin[pr.plugin] = PAN.store[pr.id];
      else if (pr.isDefault || !pr.id) delete PAN.paramsByPlugin[pr.plugin];
    }
    renderPanBar();
    if (isPan() && !curParams()) loadDefault(plugin(), false);
    refreshSpecies(); refreshLabels();
  }

  function chipTag(s) {
    const id = s.engine || 'fvs';
    return isPanId(id) ? ` <span class="etag" title="${esc(scenMeta(s))}">${esc(engineShort(id))}</span>` : '';
  }
  function scenMeta(s) {
    const id = s.engine || 'fvs';
    if (!isPanId(id)) return 'FVSjl';
    const pn = (s.params && s.params.name) || (s.result && s.result.engine_info && s.result.engine_info.params_name) || 'default params';
    let t = `${engineLabel(id)} · params: ${pn}`;
    if (s.climate && typeof ClimateUI !== 'undefined') t += ' · climate: ' + ClimateUI.summary(s.climate);
    return t;
  }

  function approx(engineId) { return ''; }   // Pan volumes now come from FIA species equations (no longer flagged)
  // relabel volume metrics when the shown/selected engine is a Pan one
  function refreshLabels() {
    const id = (typeof lastSim !== 'undefined' && lastSim && lastSim.engine) || PAN.engine;
    const sfx = approx(id);
    [['simMetric', 'volume', 'Standing volume (ft³)'], ['simMetric', 'removed_volume', 'Removed volume (ft³)'],
     ['simMapMetric', 'volume', 'Standing volume (ft³/ac)']].forEach(([sid, v, base]) => {
      const o = el(sid) && [...el(sid).options].find(x => x.value === v);
      if (o) o.textContent = base + sfx;
    });
  }

  /* ---------------- request building / validation ---------------- */
  function simBody(geom, p) {
    const pp = Plan.forEngine(p, PAN.engine).plan;                   // the one plan, as the engine reads it (plan.js; FVSjl: thins and plants)
    const body = { geometry: geom, plan: pp, engine: PAN.engine };
    pp.actions.forEach(a => { if ((a.kind === 'bau_harvest' || a.kind === 'rx_harvest') && !reservable(a)) a.reserved = false; });   // reserved: public owners only (a plan saved before may carry it)
    if (isPan()) {
      const pr = curParams();
      if (pr && !pr.isDefault && pr.params_id) body.params_id = pr.params_id;
      const e = engineById(PAN.engine);
      if (e && e.climate) body.climate = PAN.climate ? clone(PAN.climate) : null;
    }
    return body;
  }

  async function recoverFromError(msg) {
    const p = curParams();
    if (!isPan() || !p || p.isDefault || !p.yaml || !/params/i.test(msg || '')) return false;
    try { const info = await postYaml(p.yaml); PAN.paramsByPlugin[info.plugin] = info; return true; }
    catch (_) { return false; }
  }

  const num = v => typeof v === 'number' && isFinite(v);
  function harvestProblems(a, p) {
    const out = [], add = (path, msg) => out.push({ path, msg });
    const s = a.selection || {}, r = a.removal || {}, st = a.stands || {};
    if (!(Number.isInteger(a.cycle) && a.cycle >= 0 && a.cycle <= (p.cycles || 1) - 1)) add('cycle', `"at" must be a whole period from 0 to ${(p.cycles || 1) - 1}`);
    if (!(Number.isInteger(a.repeat_every) && a.repeat_every >= 0)) add('repeat_every', '"repeat every" must be a whole number of periods, 0 or more (0 = once)');
    if (!num(s.age_lo) || s.age_lo < 0) add('selection.age_lo', 'the least age must be 0 or more');
    if (!num(s.age_hi) || s.age_hi < (s.age_lo || 0)) add('selection.age_hi', 'the most age must be at least the least');
    if (!num(s.dbh_lo) || s.dbh_lo < 0) add('selection.dbh_lo', 'the least diameter must be 0 or more');
    if (!num(s.dbh_hi) || s.dbh_hi < (s.dbh_lo || 0)) add('selection.dbh_hi', 'the most diameter must be at least the least');
    if (!String(s.species || '').trim()) add('selection.species', 'choose the species to cut, or all species');
    if (r.type !== 'clearcut') {
      if (!num(r.value) || r.value < 0) add('removal.value', 'the amount must be 0 or more');
      else if (r.type === 'percent_biomass' && r.value > 100) add('removal.value', 'a share is 0–100 %');
    }
    if (st.rank !== 'budget' && (!num(st.area_pct) || st.area_pct <= 0 || st.area_pct > 100)) add('stands.area_pct', 'the share of the stands must be above 0 and at most 100 %');
    if (st.rank === 'budget') for (const k of ['target_expr', 'priority_expr', 'credit_expr']) if (!String((st.budget || {})[k] || '').trim()) add('stands.budget.' + k, 'the budget needs its three expressions');
    if (a.plant_after) {
      const pa = a.plant_after;
      if (!String(pa.species || '').trim()) add('plant_after.species', 'say which species to plant after');
      if (!num(pa.tpa) || pa.tpa <= 0) add('plant_after.tpa', 'trees per acre to plant must be above 0');
      if (!num(pa.survival) || pa.survival < 0 || pa.survival > 100) add('plant_after.survival', 'survival is 0–100 %');
    }
    return out;
  }
  /* what stops a run, the engine's own limits aside (those are Plan.forEngine's): preflightAt -> '' or { text, i, path }; preflight -> its text */
  const preflight = p => { const r = preflightAt(p); return r ? r.text : ''; };
  function preflightAt(p) {
    const e = engineById(PAN.engine);
    if (!e || !e.enabled) return { text: 'This engine is not available on this server: choose another.', i: -1, path: '' };
    if (p.actions.filter(a => a.kind === 'bau_harvest' || a.kind === 'rx_harvest').length > 1) return { text: 'A plan holds one Cut as usual (the survival model or the prescriptions): remove one.', i: -1, path: '' };
    if (!(p.cycles >= 1 && p.period >= 1)) return { text: 'The periods and the years of a period must be 1 or more.', i: -1, path: '' };
    for (let i = 0; i < p.actions.length; i++) {
      const a = p.actions[i], at = t => ({ text: `Action ${i + 1} (${Plan.tagOf(a)}): ${t}`, i, path: '' });
      if (a.kind === 'harvest') { const pr = harvestProblems(a, p); if (pr.length) return { ...at(pr[0].msg), path: pr[0].path }; }
      if (a.kind === 'bau_harvest') { const pr = bauProblem(a); if (pr) return at(pr); }
      if (a.kind === 'rx_harvest') { const pr = RxUI.problem(a); if (pr) return at(pr); }
      if (a.kind === 'plant' && (!(a.tpa > 0) || !(a.survival >= 0 && a.survival <= 100))) return at('trees per acre must be above 0 and survival 0–100 %');
    }
    return '';
  }

  /* ---------------- harvest action ---------------- */
  const REMOVAL = [['residual_ba', 'leave basal area'], ['residual_tpa', 'leave trees per acre'], ['residual_sdi', 'leave stand density index'],
                   ['percent_biomass', 'take a share of the biomass'], ['clearcut', 'all trees (clearcut)']];
  const DIRS = [['below', 'from below (small trees first)'], ['above', 'from above (large trees first)'], ['proportional', 'in proportion (the same share of every size)']];
  const RANKS = [['all', 'all stands'], ['max_biomass', 'the most biomass first'], ['oldest', 'the oldest first'], ['random', 'at random'],
                 ['budget', 'chosen by a harvest budget across stands (FVSjl)']];
  const UNIT = { percent_biomass: '%', residual_ba: 'ft²/ac', residual_tpa: 'trees/ac', residual_sdi: 'index', clearcut: '' };

  const newHarvest = () => Plan.cut('partial');
  function addHarvest() { plan.actions.push(newHarvest()); renderActions(); }

  /* ---------------- business-as-usual harvest (Pan src/scenario_bau.jl; conv/DECISIONS.md C18) ---------------- */
  const BAU_OWNERS = [['private', 'private'], ['national forest', 'national forest'], ['other federal', 'other federal'],
                      ['state and local', 'state and local'], ['recorded', 'as recorded for each inventory plot'],
                      ['map', 'from the ownership map (each stand its own)']];
  const BAU_LEVELS = [['recent', 'the last five years continue'], ['long_run', 'the long-run level']];
  const BAU_KINDS = ['clearcut', 'thinning', 'other cutting'];      // a result that names no kinds (an older worker): the eight States' model
  const PUBLIC_OWNERS = ['national forest', 'other federal', 'state and local'];      // reserved land (withdrawn by law from timber production) is public land: the box is offered for these owners only
  const reservable = a => PUBLIC_OWNERS.includes(a.owner);
  function newBau() { return { kind: 'bau_harvest', label: 'Business as usual', owner: 'private', reserved: false, level: 'recent', multiplier: 1, replicates: 5 }; }
  function addBau() {
    if (plan.actions.some(a => a.kind === 'bau_harvest' || a.kind === 'rx_harvest')) return;      // one harvest generator per plan (the survival model or the prescriptions)
    plan.actions.push(newBau()); renderActions();
  }
  function bauProblem(a) {
    if (!BAU_OWNERS.some(o => o[0] === a.owner)) return 'choose an owner';
    if (a.owner === 'map' && !RxUI._state().OWNER_MAP) return 'the ownership map is not on this server: choose an owner';
    if (!(a.multiplier > 0 && a.multiplier <= 10)) return 'the rate multiplier must be above 0 and at most 10';
    if (!(Number.isInteger(a.replicates) && a.replicates >= 1 && a.replicates <= 30)) return 'runs must be a whole number from 1 to 30';
    return '';
  }
  function bauSummary(a) {
    if (a.kind === 'rx_harvest') return RxUI.summary(a);
    return `business as usual (harvest model): ${a.owner === 'recorded' ? 'recorded owners' : a.owner === 'map' ? 'owners from the map' : a.owner}${a.reserved && reservable(a) ? ', reserved' : ''}, ` +
      `${a.level === 'long_run' ? 'long-run level' : 'recent level'}${a.multiplier !== 1 ? ` × ${a.multiplier}` : ''}, ${a.replicates} run${a.replicates === 1 ? '' : 's'}`;
  }
  function bauRow(a, i) {
    if (a.kind === 'rx_harvest') return RxUI.row(a, i);             // the other generator: prescriptions (rx.js)
    const opt = (items, sel) => items.map(([v, t]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${t}</option>`).join('');
    if (a.owner === 'map') RxUI.ensure(renderActions);          // whether the server has the ownership map comes with the rules file: ask for it (once), then draw the row again
    return `<span class="tag harvest" title="Stands are cut at the yearly rates of the harvest survival model fitted to the forest inventory (FIA; in Georgia and Florida the model of those two States, elsewhere that of eight southern States)">Business as usual</span>
      ${RxUI.methodSelect(a, i)}
      <label>owner</label><select data-b="owner" data-i="${i}" title="who owns the land: private land is cut far more often than public land. 'As recorded' takes each inventory plot's own owner, which is the owner of the plot the vegetation was taken from, not of this place. 'From the ownership map' reads the owner of each stand's own ground (family, corporate and timber-investment land are cut at the same rates by this model, each with its own way of choosing the trees).">${opt(BAU_OWNERS, a.owner)}</select>
      ${a.owner === 'map' && !RxUI._state().OWNER_MAP ? '<div class="rxwarn">The ownership map is not on this server: choose an owner.</div>' : ''}
      ${a.owner === 'map' ? `<label>federal is</label><select data-b="federal_class" data-i="${i}" title="the map knows federal land as one class: which federal owner this model takes it for">${opt([['national forest', 'national forest'], ['other federal', 'other federal']], a.federal_class || 'national forest')}</select>` : ''}
      ${reservable(a) ? `<label title="reserved land: withdrawn by law from timber production"><input type="checkbox" data-b="reserved" data-i="${i}"${a.reserved ? ' checked' : ''}> reserved</label>` : ''}
      <label>years ahead</label><select data-b="level" data-i="${i}" title="the general level of cutting in the simulated years: that of the last five fitted years, or the average of all the fitted years">${opt(BAU_LEVELS, a.level)}</select>
      <label>× rate</label><input type="number" class="num" min="0.1" max="10" step="0.1" value="${a.multiplier}" data-b="multiplier" data-i="${i}" title="multiply every rate (1 = as fitted; 1.2 = a fifth more cutting)">
      <label>runs</label><input type="number" class="num" min="1" max="30" step="1" value="${a.replicates}" data-b="replicates" data-i="${i}" title="which stand is cut is drawn at random: the result is the mean of this many runs, and the table shows the least and the most">
      <button class="rm" data-rm="${i}" title="remove">×</button>
      <div class="baunote">Experimental. At the start of every cycle each stand is cut or not, with the probability the model gives for its age, its trees, its owner and its place. Georgia and Florida: four kinds of cutting, the leading species counts too, and the prescriptions’ cutting table of the owner class says which trees go. Elsewhere the older model of eight States: three kinds, thinning from below and other cutting from above. A clearcut stand is planted or left to regenerate as the inventory records for such stands. The Georgia and Florida model on held-out inventory plots, without a growth model: 1.04 cuttings expected for each one recorded (clearcuts 1.00, thinnings 1.06); on the years after 2017 1.21 (thinnings 1.30), too many.</div>`;
  }
  function bauHTML(b) {
    if (b.generator === 'prescriptions') return RxUI.resultHTML(b);
    const n = b.replicates || 1, area = b.area_acres || 0, P = b.period || 1, ks = b.kinds && b.kinds.length ? b.kinds : BAU_KINDS;
    const f = x => x >= 100 ? Math.round(x).toLocaleString() : String(Math.round(x * 10) / 10);
    const cell = (c, k) => f(c.acres[k]) + (n > 1 ? ` <span class="muted">(${f(c.acres_min[k])}–${f(c.acres_max[k])})</span>` : '');
    const rows = b.cycles.map(c => {
      const total = ks.reduce((s, k) => s + c.acres[k], 0);
      return `<tr><td>+${c.cycle * P} to ${(c.cycle + 1) * P} yr</td>${ks.map(k => `<td>${cell(c, k)}</td>`).join('')}<td>${area > 0 ? (100 * total / area / P).toFixed(2) + ' %' : '–'}</td></tr>`;
    }).join('');
    const s = b.settings || {}, m = b.model || {};
    return `<b>Business-as-usual harvest (experimental)</b>: acres cut per cycle${n > 1 ? `, mean of ${n} runs (least–most)` : ', one run'}
      <table class="bautab"><tr><th>years</th>${ks.map(k => `<th>${esc(k)}</th>`).join('')}<th>area cut per year</th></tr>${rows}</table>
      <div class="muted">of ${f(area)} simulated acres · owner: ${s.owner === 'map' ? 'from the ownership map' : esc(String(s.owner))}${s.reserved === true ? ', reserved' : ''} · ${s.level === 'long_run' ? 'long-run level' : 'level of the last five fitted years'}${s.multiplier && s.multiplier !== 1 ? ` × ${s.multiplier}` : ''}
        · ${(b.models && b.models.length ? b.models : [m]).map(x => `model fitted on ${(x.intervals || 0).toLocaleString()} inventory intervals (${esc((x.states || []).join(', '))}), ${esc(String(x.made || ''))}`).join('; and ')}${b.models_mixed ? ': stands in and outside Georgia and Florida were cut by different models' : ''}</div>`;
  }
  function showBau(d) {
    const box = el('bauBox'); if (!box) return;
    const b = d && d.bau;
    if (d && !b && d.plan_had_bau) {       // asked for, but nothing came back: a server or Pan worker from before this scenario existed runs the plan without cutting
      box.hidden = false;
      box.innerHTML = '<b>No business-as-usual result came back.</b> The server or its Pan worker runs an older version, which ignores this action: nothing was cut. Restart the Forest Explorer.';
      return;
    }
    if (!b || !b.cycles || !b.cycles.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false; box.innerHTML = bauHTML(b);
  }

  const harvestSummary = (a, p) => Plan.summary(a, p) + (a.plant_after && PAN.engine === 'pan-hbad4p' ? ' (HBAD4P: the planted trees show 4 years later, at 1 inch)' : '');

  const getPath = (o, path) => path.split('.').reduce((x, k) => (x == null ? x : x[k]), o);
  function setPath(o, path, v) { const ks = path.split('.'); const last = ks.pop(); const t = ks.reduce((x, k) => x[k], o); t[last] = v; }

  /* the one cutting action (docs/USABILITY.md B): the same row for every engine; what the chosen engine cannot do is marked on its field, which stays
     editable (refreshHarvestRow) */
  function harvestRow(a, i, p) {
    const s = a.selection, r = a.removal, st = a.stands, pa = a.plant_after, bud = st.rank === 'budget' ? (st.budget || {}) : null;
    const F = (path, type, extra = '', cls = '') => {
      const v = getPath(a, path);
      const val = (type === 'n' && !num(v)) ? '' : esc(v);
      return `data-i="${i}" data-h="${path}" data-t="${type}" value="${val}" ${extra}`;
    };
    const sp = (path, label) => speciesPick(getPath(a, path), `data-i="${i}" data-h="${path}" data-t="s"`, label, path === 'selection.species');
    const n = (path, label, extra = '') => `<input type="number" class="num" ${F(path, 'n', extra)} aria-label="${label}" title="${label}">`;
    const sel = (path, items, label, dis) => `<select data-i="${i}" data-h="${path}" data-t="s" aria-label="${label}" title="${label}"${dis ? ' disabled' : ''}>${_opt(items, getPath(a, path))}</select>`;
    const tx = (path, label, w) => `<input ${F(path, 's')} style="width:${w}px" aria-label="${label}" title="${label}">`;
    const cc = r.type === 'clearcut';
    return `<div class="hv">
      <div class="hl"><span class="tag harvest">${Plan.tagOf(a)}</span>
        <input class="wide" ${F('label', 's')} aria-label="name of the cut" title="a name (optional)" placeholder="name">
        <label>at</label>${n('cycle', 'the period of the cut (0 = now)', `min="0" max="${(p.cycles || 1) - 1}" step="1"`)}<span class="dim">${a.cycle === 0 ? 'now' : '+' + (a.cycle * p.period) + ' yr'}</span>
        <label>repeat every</label>${n('repeat_every', 'repeat every N periods (0 = once)', 'min="0" step="1"')}<span class="dim">periods (0 = once)</span>
        <button class="rm" data-rm="${i}" title="remove the action" aria-label="remove the action">×</button></div>
      <div class="hl grpbox"><label>which trees</label>species ${sp('selection.species', 'species')}
        <label>age</label>${n('selection.age_lo', 'the least age (years)', 'min="0"')}–${n('selection.age_hi', 'the most age (years)', 'min="0"')}
        <label>diameter</label>${n('selection.dbh_lo', 'the least diameter at breast height (in)', 'min="0" step="any"')}–${n('selection.dbh_hi', 'the most diameter at breast height (in)', 'min="0" step="any"')}″</div>
      <div class="hl grpbox"><label>cut</label>${sel('removal.type', REMOVAL, 'what the cut leaves or takes')}
        ${cc ? '' : n('removal.value', 'the amount', 'min="0" step="any"')}<span class="dim">${UNIT[r.type] || ''}</span>
        ${sel('removal.direction', DIRS, 'which trees go first', cc)}</div>
      <div class="hl grpbox"><label>stands</label>${sel('stands.rank', RANKS, 'which stands are cut')}
        ${bud ? '' : `<label>share</label>${n('stands.area_pct', 'the share of the stands cut (%)', 'min="1" max="100" step="any"')}%`}
        <label class="chk" style="margin-left:8px"><input type="checkbox" data-i="${i}" data-h="plant_after.on" data-t="b"${pa ? ' checked' : ''}> plant after</label>
        ${pa ? `${sp('plant_after.species', 'species to plant after')} ${n('plant_after.tpa', 'trees per acre to plant', 'min="1"')}trees/ac
          <label>survive</label>${n('plant_after.survival', 'the share of planted trees that survive (%)', 'min="0" max="100"')}%` : ''}</div>
      ${bud ? `<div class="hl grpbox budget"><label title="FVSjl's harvest budget across stands: each period it cuts the stands of highest priority until the target is met">budget</label>
        <label>target</label>${tx('stands.budget.target_expr', 'what to harvest each period across the area (an FVS Event Monitor expression)', 90)}
        <label>priority</label>${tx('stands.budget.priority_expr', 'the order of the stands: the highest are cut first', 80)}
        <label>credit</label>${tx('stands.budget.credit_expr', 'what cutting a stand counts toward the target', 90)}
        <button type="button" class="mini" data-budget="${i}" title="The budget's own run: how much of the target each period meets (FVSjl)">Try the budget…</button></div>` : ''}
      <div class="hsum" data-hsum="${i}"></div></div>`;
  }

  /* what the chosen engine cannot do of this row: the field marked "not with <engine>", the reason in its tooltip (plan.js) */
  function markEngine(host) {
    host.querySelectorAll('.nwtag').forEach(x => x.remove()); host.querySelectorAll('.nw').forEach(x => x.classList.remove('nw'));
    const name = shortLabel();
    for (const q of Plan.problemsFor(plan, PAN.engine)) {
      const row = host.children[q.i]; if (!row) continue;
      const f = q.path && (row.querySelector(`[data-h="${q.path}"]`) || (q.path === 'removal.type' ? null : row.querySelector(`[data-h^="${q.path.split('.')[0]}"]`)));
      const tag = document.createElement('span'); tag.className = 'nwtag'; tag.textContent = 'not with ' + name; tag.title = q.text;
      if (f) { f.classList.add('nw'); f.title = q.text; (f.closest('label') || f).after(tag); }
      else { const t = row.querySelector('.tag'); if (t) t.after(tag); }
    }
  }

  function refreshHarvestRow(host, i) {
    const a = plan.actions[i], row = host.querySelector(`[data-hsum="${i}"]`); if (!row) return;
    const probs = harvestProblems(a, plan);
    row.textContent = harvestSummary(a, plan) + (probs.length ? '  ⚠ ' + probs.map(x => x.msg).join('; ') : '');
    row.classList.toggle('bad', probs.length > 0);
    host.querySelectorAll(`[data-i="${i}"][data-h]`).forEach(inp => inp.classList.toggle('bad', probs.some(x => x.path === inp.dataset.h)));
    const act = row.closest('.act'); if (act) act.classList.toggle('invalid', probs.length > 0);
  }

  // called by renderActions after the rows are in the DOM
  function bindActions(host) {
    bindSpeciesPicks(host);
    host.querySelectorAll('[data-h]').forEach(inp => {
      const handler = e => {
        const i = +inp.dataset.i, path = inp.dataset.h, t = inp.dataset.t, a = plan.actions[i];
        if (path === 'plant_after.on') {
          a.plant_after = inp.checked ? { species: (curParams() && curParams().species && curParams().species[0]) || 'PITA', tpa: 600, survival: 80 } : null;
          renderActions(); return;
        }
        let v = t === 'n' ? (inp.value === '' ? NaN : +inp.value) : inp.tagName === 'DETAILS' ? inp.dataset.v : inp.value;      // (a species checklist holds its value in data-v)
        if (path === 'selection.species' || path === 'plant_after.species') v = String(v).replace(/\s+/g, '');
        setPath(a, path, v);
        if (path === 'stands.rank' && v === 'budget' && !a.stands.budget) a.stands.budget = { target_expr: '1000', priority_expr: 'BBA', credit_expr: 'BBA' };
        if (e.type === 'change' && ['cycle', 'removal.type', 'stands.rank'].includes(path)) { renderActions(); return; }
        refreshHarvestRow(host, i); markEngine(host); if (typeof updateRunLine === 'function') updateRunLine();
      };
      inp.addEventListener('change', handler);
      if (inp.dataset.t !== 'b' && inp.tagName === 'INPUT') inp.addEventListener('input', handler);
    });
    plan.actions.forEach((a, i) => { if (a.kind === 'harvest') refreshHarvestRow(host, i); });
    markEngine(host);
    host.querySelectorAll('[data-budget]').forEach(b => b.onclick = () => {          // the budget's own run (app.js #landscapeGrp), with this row's budget
      const bu = plan.actions[+b.dataset.budget].stands.budget, g = el('landscapeGrp'); if (!g) return;
      el('lsTarget').value = bu.target_expr; el('lsPriority').value = bu.priority_expr; el('lsCredit').value = bu.credit_expr;
      g.hidden = false; g.open = true; g.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    host.querySelectorAll('[data-b]').forEach(inp => inp.addEventListener('change', () => {      // the business-as-usual row
      const a = plan.actions[+inp.dataset.i], f = inp.dataset.b;
      if (f === 'method') {                                          // the survival model or the prescriptions: the settings they share are kept
        if (inp.value === a.kind) return;
        plan.actions[+inp.dataset.i] = inp.value === 'rx_harvest' ? RxUI.fresh(a)
          : Object.assign(newBau(), { reserved: !!a.reserved, multiplier: a.multiplier, replicates: a.replicates, owner: ['family', 'corporate', 'timber investment'].includes(a.owner) ? 'private' : a.owner },
                          a.owner === 'map' ? { federal_class: a.federal_class || 'national forest' } : {});
        const b = plan.actions[+inp.dataset.i]; if (!reservable(b)) b.reserved = false; renderActions(); return;
      }
      a[f] = f === 'reserved' ? inp.checked : (f === 'multiplier' || f === 'replicates') ? +inp.value : inp.value;
      if (f === 'owner' && !reservable(a)) a.reserved = false;
      if (a.kind === 'rx_harvest' && f === 'owner') { delete a.view_class; renderActions(); }          // another owner class: its rules
      if (a.kind === 'bau_harvest' && f === 'owner') { if (a.owner === 'map') a.federal_class = a.federal_class || 'national forest'; else delete a.federal_class; renderActions(); }
    }));
    RxUI.bind(host, plan, renderActions);
  }

  /* ---------------- the messages of a run: "About this run" (messages.js reads them into plain words) ---------------- */
  const li = r => `<li title="${esc(r.original)}">${esc(r.text)}</li>`;
  function showWarnings(d) {
    showBau(d);
    const box = el('simWarn'), w = (d && d.warnings) || [];
    if (!w.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    const g = Messages.group(w), det = (d && d.warning_details) || [];
    const part = (list, head, open) => list.length ? `<details class="wsec"${open ? ' open' : ''}><summary>${head} (${list.length})</summary><ul>${list.map(li).join('')}</ul></details>` : '';
    box.classList.toggle('ok', !g.problem.length);
    box.innerHTML = `<b>About this run</b>` +
      (g.problem.length ? `<div class="wprob"><div class="whead">Not done as asked</div><ul>${g.problem.map(li).join('')}</ul></div>` : '<div class="wnone">Everything asked was done.</div>') +
      part(g.data, 'Data filled in', false) + part(g.method, 'How this run was made', false) +
      (det.length ? `<details class="wsec"><summary>Stand by stand (${det.length})</summary><ul>${det.map(x => li(Messages.read(x))).join('')}</ul></details>` : '');
  }
  function statusWithWarnings(msg, d) {
    const np = Messages.group((d && d.warnings) || []).problem.length;      // the status line counts what was not done as asked; the rest is in "About this run"
    setStatus(msg + (np ? ` — ⚠ ${np} thing${np === 1 ? '' : 's'} not done as asked: see "About this run"` : ''));
    showWarnings(d);
  }

  return { init, setEngine, engineDetail, isPan, plugin, engineLabel, esc, clone, snapshot, restore, chipTag, scenMeta, approx, refreshLabels, bauProblem,
           simBody, recoverFromError, preflight, harvestSummary, harvestRow, bauSummary, bauRow, bauHTML, bindActions, showWarnings, statusWithWarnings,
           postYaml, loadSamples, fillSampleSelects, refreshSpecies, speciesPick, speciesList, spName, isPanId, engineById, curParams, accept, newHarvest, harvestProblems,
           renderPanBar, markEngine, shortLabel, preflightAt, setFvsSpecies: l => { PAN.fvsSpl = l; refreshSpecies(); } };
})();
