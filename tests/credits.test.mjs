// begin = check only, commit = consume after the export really happened
import { makeHandler } from '../appwrite/functions/api/src/main.js';
import { mockDb } from './mockdb.mjs';
const { db } = mockDb();
const call = async (uid, body) => { let out; const res = { json: (o) => (out = o) };
  await makeHandler(db, { async list() { return { users: [], total: 0 }; } })({ req: { headers: uid ? { 'x-appwrite-user-id': uid } : {}, bodyJson: body }, res, error: () => {} }); return out; };
process.env.ADMIN_USER_ID = 'admin1';
const log = []; const ok = (c, m) => log.push((c ? 'PASS ' : 'FAIL ') + m);
for (let i = 0; i < 6; i++) { const st = await call('admin1', { action: 'admin_setup' }); if (st && st.ready) break; }
// --- free user
let r = await call('u1', { action: 'begin', size: 1000 });
ok(r.ok && r.mode === 'free' && r.media === false && r.preview_messages === 50, 'new user: begin offers the free text-only export');
r = await call('u1', { action: 'begin', size: 1000 });
ok(r.ok && r.mode === 'free', 'begin twice (uploading again without exporting) does not use up the free export');
ok((await call('u1', { action: 'status' })).free_used === false, 'free export still unused after begin');
r = await call('u1', { action: 'commit', mode: 'free' });
ok(r.ok, 'commit(free) after a real export succeeds');
ok((await call('u1', { action: 'status' })).free_used === true, 'free export is used only after commit');
r = await call('u1', { action: 'begin', size: 1000 });
ok(!r.ok && /free export/.test(r.reason), 'begin is refused once the free export is used');
// --- credit user
await call('admin1', { action: 'admin_sponsor', userId: 'u2', credits: 2 });
r = await call('u2', { action: 'begin', size: 1000 });
ok(r.ok && r.mode === 'credit' && r.media === true && r.preview_messages === 0, 'user with credits: begin offers the full chat with media');
ok((await call('u2', { action: 'status' })).credits === 2, 'begin does not take a credit');
await call('u2', { action: 'begin', size: 1000 }); await call('u2', { action: 'begin', size: 1000 });
ok((await call('u2', { action: 'status' })).credits === 2, 'repeated begin still takes nothing');
r = await call('u2', { action: 'commit', mode: 'credit' });
ok(r.ok && r.credits === 1, 'commit(credit) takes exactly one credit');
ok((await call('u2', { action: 'status' })).credits === 1, 'balance is 1 after one export');
await call('u2', { action: 'commit', mode: 'credit' });
r = await call('u2', { action: 'commit', mode: 'credit' });
ok(!r.ok, 'commit cannot take a credit that does not exist');
ok((await call('u2', { action: 'status' })).credits === 0, 'balance never goes below 0');
ok((await call('u2', { action: 'commit', mode: 'bogus' })).ok === false, 'commit rejects an unknown mode');
ok((await call(null, { action: 'commit', mode: 'credit' })).ok === false, 'commit needs a signed-in user');
ok((await call('u3', { action: 'begin', size: 5e12 })).ok === false, 'oversized file refused at begin');
console.log(log.join('\n') + '\n' + (log.some((l) => l.startsWith('FAIL')) ? 'SOME FAILED' : 'ALL PASSED (' + log.length + ')'));
process.exit(log.some((l) => l.startsWith('FAIL')) ? 1 : 0);
