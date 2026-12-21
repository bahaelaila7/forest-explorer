/* The Explorer's version is in ONE place, public/version.json; Project.toml carries the same number, and CHANGELOG.md's newest entry is of it.
   node test/version.js     PASS / FAIL lines, exit 1 on any FAIL */
const fs = require('fs'), path = require('path');
const APP = path.join(__dirname, '..');
let bad = 0; const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); if (!ok) bad++; };
const v = JSON.parse(fs.readFileSync(path.join(APP, 'public', 'version.json'), 'utf8'));
check('version.json holds a version MAJOR.MINOR.PATCH and a date', /^\d+\.\d+\.\d+$/.test(v.version) && /^\d{4}-\d{2}-\d{2}$/.test(v.date), JSON.stringify(v));
const toml = (fs.readFileSync(path.join(APP, 'Project.toml'), 'utf8').match(/^version\s*=\s*"([^"]+)"/m) || [])[1];
check('Project.toml carries the same version', toml === v.version, `Project.toml ${toml}, version.json ${v.version}`);
const top = (fs.readFileSync(path.join(APP, 'CHANGELOG.md'), 'utf8').match(/^## (\d+\.\d+\.\d+)/m) || [])[1];
check("CHANGELOG.md's newest entry is of this version", top === v.version, `CHANGELOG ${top}`);
process.exit(bad ? 1 : 0);
