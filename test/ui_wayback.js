// The Esri archive in the background picker (public/app.js): the releases offered, the walk over the releases that hold a different picture at a
// place, and the picture's date. Plain run: no network. With --live: asks Esri (the list of releases, and a point in Kansas far from any project
// ground) that the release numbers are the last of their years and that the two services answer as the page reads them.
//   node test/ui_wayback.js [--live]
const fs = require('fs'), path = require('path'); const pub = path.join(__dirname, '..', 'public');
const src = fs.readFileSync(path.join(pub, 'app.js'), 'utf8'), html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('not found in app.js: ' + a); return src.slice(i, j); };
const code = cut('const WAYBACK = ', '// key-free raster basemaps') + cut('const wbLevel = ', 'function showPicturesHere');
const M = new Function(code + '; return { WAYBACK, wbBase, wbLevel, wbDay, wbTaken, waybackList, wbWalk, esriPicturesHere, wbDistinct, pictureText };')();
let bad = 0; const check = (name, ok, note = '') => { console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (ok || !note ? '' : '  — ' + note)); if (!ok) bad++; };

const offered = [...html.matchAll(/value="wayback(\d{4})"/g)].map(m => +m[1]);
check('every Esri year of the picker has a release, and every release is offered', JSON.stringify(offered) === JSON.stringify(M.WAYBACK.map(r => r[0])), offered.join(' '));
check('the years run without a gap and a release names its record of the pictures by its year', M.WAYBACK.every((r, i) => r[0] === M.WAYBACK[0][0] + i && r[3].startsWith(r[0] + '_r') && r[2].endsWith(' ' + r[0])));
const b = M.wbBase(26120, 'as published 21 Dec 2021', '2021_r17');
check('a release\'s tiles carry its number; rows before columns', b.tiles[0].endsWith('/tile/26120/{z}/{y}/{x}') && b.maxzoom === 19 && b.meta === '2021_r17');
check('the tile level of a 256-pixel source at a map zoom, kept to 10..19', M.wbLevel(17.1) === 18 && M.wbLevel(16.9) === 17 && M.wbLevel(3) === 10 && M.wbLevel(21) === 19);

// six releases, newest first. The newest two show the tile of r4; r3 its own; r2 holds no tile at level 18 and shows r1's at level 17
const list = [6, 5, 4, 3, 2, 1].map(n => ({ num: n, iso: '202' + n + '-01-01', meta: 'm' + n })); const asked = [];
const ask = (num, level) => { asked.push(num + '@' + level); const yes = sel => Promise.resolve({ valid: true, data: [1], ...(sel ? { select: [sel] } : {}) });
  if (num === 6) return yes(4); if (num === 3) return yes(); if (num === 2) return level === 18 ? Promise.resolve({ valid: false, data: [0] }) : yes(1); if (num === 1) return yes(); return Promise.resolve(null); };
const D = (t, src) => ({ date: new Date(t), source: src });
(async () => {
  const found = await M.wbWalk(list, ask, 18);
  check('the walk: the release a tile comes from, then the release before that one; a level down where an older release holds no tile',
        JSON.stringify(found.map(r => r.num + '@' + r.level)) === '["4@18","3@18","1@17"]' && asked.join(' ') === '6@18 3@18 2@18 2@17', asked.join(' ') + ' -> ' + JSON.stringify(found.map(r => r.num + '@' + r.level)));
  const none = await M.wbWalk(list, () => Promise.resolve({ valid: false }), 13);
  check('the walk ends at the least level where no release holds a tile', none.length === 0);
  const d = M.wbDistinct([{ num: 4, taken: D(1e12, 'Vivid WV03') }, { num: 3, taken: D(1e12, 'Vivid WV03') }, { num: 2, taken: null }, { num: 1, taken: D(9e11, 'Vivid WV02') }]);
  check('releases with the same day and source are one picture (the newest is kept); one without a date stays', d.map(r => r.num).join(' ') === '4 2 1');
  check('the picture\'s line: the day and the source; no date; not an Esri release', M.pictureText(D(Date.UTC(2021, 7, 4), 'Vivid WV03')) === 'taken 4 Aug 2021 (Vivid WV03)' && M.pictureText(null) === 'no date on record here' && M.pictureText(undefined) === '');
  if (process.argv.includes('--live')) {
    const all = await M.waybackList(); const last = {}; all.forEach(r => { const y = r.iso.slice(0, 4); if (!last[y]) last[y] = r; });       // newest first: the first of a year is its last
    const wrong = M.WAYBACK.filter(([y, num, day, meta]) => !last[y] || last[y].num !== num || last[y].meta !== meta || M.wbDay(new Date(last[y].iso + 'T00:00:00Z')) !== day).map(r => r[0]);
    check('live: every release offered is the last of its year in Esri\'s list, with its day and its record', all.length >= 190 && wrong.length === 0, 'wrong: ' + wrong.join(' '));
    const here = await M.esriPicturesHere(-98.0, 39.0, 16.2);
    console.log('      Kansas test point:', here.map(r => `${r.iso} level ${r.level} ${r.taken ? M.wbDay(r.taken.date) + ' ' + r.taken.source : 'no date'}`).join(' | '));
    check('live: Esri names the releases with a different picture at a point, newest first, each with the day its picture was taken',
          here.length >= 2 && here.every((r, i) => !i || r.iso < here[i - 1].iso) && here.filter(r => r.taken).length >= here.length - 1);
    const p = await M.wbTaken('2022_r15', -98.0, 39.0, 16);
    check('live: the picture of the December 2022 release at the point has a day before the release', !!p && p.date < new Date('2022-12-15') && p.source.length > 0, p ? M.wbDay(p.date) : 'no answer');
  }
  console.log(bad ? `FAILED: ${bad}` : 'UI_WAYBACK_DONE'); process.exit(bad ? 1 : 0);
})();
