// How long saving and syncing take with a big made-up dataset (2026-12-02). Run: node scripts/bench-sync.js
const os = require('os'), fs = require('fs'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-bench-'));
const S = require('../server/lib/storage.js');
S.openDb && S.openDb();
const now = Date.now(), lorem = n => 'Notes about the work, what was agreed and what is next. '.repeat(n);
const clients = Array.from({ length: 400 }, (_, i) => ({ id: 'c' + i, name: 'Client ' + i, color: '#888', notes: lorem(4) }));
const tasks = Array.from({ length: 5000 }, (_, i) => ({ id: 't' + i, title: 'Task number ' + i + ' with a fairly normal title', clientId: 'c' + (i % 400), dueDate: '2026-12-' + String(1 + i % 28).padStart(2, '0'), done: i % 3 === 0, owner: 'me', notes: i % 5 ? '' : lorem(6), createdAt: now - i * 6e5 }));
const meetings = Array.from({ length: 800 }, (_, i) => ({ id: 'm' + i, clientId: 'c' + (i % 400), start: now - i * 864e5 / 3, notes: lorem(30), itemIds: [] }));
const doc = { tasks, clients, meetings, settings: {}, pluginData: { garden: { plants: Array.from({ length: 300 }, (_, i) => ({ i, at: now })) } } };
const json = JSON.stringify(doc); console.log('document size', (json.length / 1048576).toFixed(2), 'MB');
let t = Date.now(); S.importDoc({ json, updatedAt: now }, 'bench'); console.log('import', Date.now() - t, 'ms');
const time = (name, f) => { const t = process.hrtime.bigint(); const r = f(); console.log(name, Number(process.hrtime.bigint() - t) / 1e6 | 0, 'ms'); return r; };
time('push 1 change (normal sync)', () => S.syncPush([{ kind: 'task', id: 't1', data: { ...tasks[1], title: 'changed' }, at: Date.now() }], 'dev', S.curRev()));
time('first sync of a new device (pull everything)', () => JSON.stringify(S.syncPull(0)).length);
time('assemble the whole document', () => JSON.stringify(S.assemble()).length);
time('daily: maintain (assemble + JSON backup + tidy)', () => S.maintain(true));
S.closeDb(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
