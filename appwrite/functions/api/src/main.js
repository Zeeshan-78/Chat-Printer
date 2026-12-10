// Chat Printer backend (Appwrite Function). Every quota and payment rule lives here, on the server.
// Visitors never get direct access to the database; they can only call the actions below.
//
// Plan model (v4): no subscriptions.
//   - Free: one lifetime export, text only, first FREE_PREVIEW_MESSAGES messages of the chat.
//   - Paid: every export costs one credit. A credit is bought for PRICE_PKR (see PRICES) and is
//     consumed by the next export. Admin can also grant credits directly ("sponsor").
import { Client, TablesDB, Users, Query, ID, TablesDBIndexType } from 'node-appwrite';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const MB = 1048576;
const FREE_PREVIEW_MESSAGES = 50; // free export is truncated to this many messages, no media
const MAX_BYTES = 1024 * MB; // safety cap on any uploaded zip, paid or free
const T = { acct: 'accounts', pay: 'payments', sms: 'bank_sms' };
const METHODS = ['JazzCash', 'Easypaisa', 'SadaPay'];
const PRICE_PKR = 100; // PKR price of one export credit. Other currencies: set in public/config.js (CHATPRINTER.prices) to match your Paddle prices.
const NOPE = { ok: false, reason: 'Not allowed.' };
const DB = () => process.env.DATABASE_ID || 'chatprinter';
const code = (e) => (e && (e.code || e.status)) || 0;

async function getAcct(db, uid) {
  const base = { databaseId: DB(), tableId: T.acct, rowId: uid };
  try {
    return await db.getRow(base);
  } catch (e) {
    if (code(e) !== 404) throw e;
    try {
      return await db.createRow({ ...base, data: { userId: uid, freeUsed: false, credits: 0 } });
    } catch (e2) {
      if (code(e2) !== 409) throw e2;
      return db.getRow(base);
    }
  }
}

async function status(db, uid, admin) {
  const a = await getAcct(db, uid);
  return { ok: true, free_used: !!a.freeUsed, credits: a.credits || 0, is_admin: admin };
}

// Called when a chat file is chosen. It only CHECKS what the account may do; nothing is consumed here.
// "mode" is 'credit' (full chat with media) or 'free' (text only, first FREE_PREVIEW_MESSAGES messages).
// The credit / free export is consumed later by commit(), once an export has actually been produced.
export async function begin(db, uid, size) {
  if (!Number.isFinite(size) || size < 0) return { ok: false, reason: 'Invalid file size.' };
  if (size > MAX_BYTES) return { ok: false, reason: 'This file is too large (max ' + Math.round(MAX_BYTES / MB) + ' MB).' };
  const a = await getAcct(db, uid);
  if ((a.credits || 0) > 0) return { ok: true, mode: 'credit', media: true, preview_messages: 0 };
  if (!a.freeUsed) return { ok: true, mode: 'free', media: false, preview_messages: FREE_PREVIEW_MESSAGES };
  return { ok: false, reason: 'You have used your free export. Buy a credit for PKR ' + PRICE_PKR + ' to export another chat.' };
}

// Called once, after an export (PDF / PNG / HTML) has actually been produced. Consumes one credit, or the free export.
export async function commit(db, uid, mode) {
  if (mode === 'credit') {
    let r;
    try {
      r = await db.decrementRowColumn({ databaseId: DB(), tableId: T.acct, rowId: uid, column: 'credits', value: 1, min: 0 });
    } catch (e) {
      if (code(e) === 400 || code(e) === 404) return { ok: false, reason: 'No export credits left.' };
      throw e;
    }
    if (r.credits < 0) {
      await db.incrementRowColumn({ databaseId: DB(), tableId: T.acct, rowId: uid, column: 'credits', value: 1 });
      return { ok: false, reason: 'No export credits left.' };
    }
    return { ok: true, credits: r.credits };
  }
  if (mode === 'free') {
    await getAcct(db, uid);
    await db.updateRow({ databaseId: DB(), tableId: T.acct, rowId: uid, data: { freeUsed: true } });
    return { ok: true };
  }
  return { ok: false, reason: 'Invalid mode.' };
}

const safeEq = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());
const rawBody = (req) => (typeof req.bodyText === 'string' ? req.bodyText : typeof req.bodyRaw === 'string' ? req.bodyRaw : typeof req.body === 'string' ? req.body : '');

// Pulls the Transaction ID and the amount out of a wallet confirmation SMS (formats differ, so it only trusts a labelled ID).
export function parseSms(text) {
  const t = String(text || '');
  const idm = t.match(/\b(?:tid|trx\.?\s*id|txn\.?\s*id|trans(?:action)?\.?\s*(?:id|no\.?|number)|ref(?:erence)?\.?\s*(?:id|no\.?|number)?)\b\s*[:#.\-]?\s*([A-Za-z0-9-]{6,30})/i);
  const am = t.match(/(?:rs\.?|pkr)\s*([\d,]+(?:\.\d{1,2})?)/i);
  return { tid: idm ? idm[1].toUpperCase() : '', amount: am ? Math.round(parseFloat(am[1].replace(/,/g, '')) * 100) : 0 };
}

export function verifyPaddle(raw, header, secret, nowMs = Date.now()) {
  if (!secret || !header) return false;
  const pairs = String(header).split(';').map((x) => x.split('=')).filter((x) => x.length === 2).map(([k, v]) => [k.trim(), v.trim()]);
  const ts = (pairs.find(([k]) => k === 'ts') || [])[1];
  const hs = pairs.filter(([k]) => k === 'h1').map(([, v]) => v);
  if (!ts || !hs.length || Math.abs(nowMs / 1000 - Number(ts)) > 300) return false;
  const h = createHmac('sha256', secret).update(ts + ':' + raw).digest('hex');
  return hs.some((x) => safeEq(h, x));
}

// Grants `count` export credits to a user (payment approval, admin sponsor, or Paddle webhook).
async function grantCredits(db, uid, count) {
  await getAcct(db, uid);
  await db.incrementRowColumn({ databaseId: DB(), tableId: T.acct, rowId: uid, column: 'credits', value: count });
}

async function approveRow(db, p, source) {
  await grantCredits(db, p.userId, p.credits || 1);
  await db.updateRow({ databaseId: DB(), tableId: T.pay, rowId: p.$id, data: { status: 'approved', source } });
}

async function autoMatch(db, p) {
  if (!process.env.SMS_SECRET) return false;
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const r = await db.listRows({ databaseId: DB(), tableId: T.sms, queries: [Query.greaterThan('$createdAt', since), Query.orderDesc('$createdAt'), Query.limit(200)] });
  const need = PRICE_PKR * 100;
  for (const row of r.rows) {
    if (row.matched) continue;
    const s = parseSms(row.text);
    if (s.tid === p.tid && s.amount >= need) {
      await approveRow(db, p, 'sms');
      await db.updateRow({ databaseId: DB(), tableId: T.sms, rowId: row.$id, data: { matched: p.$id } });
      return true;
    }
  }
  return false;
}

async function smsHook(db, req, res) {
  if (!process.env.SMS_SECRET) return res.json({ ok: false, reason: 'SMS verification is not enabled.' }, 503);
  if (!safeEq(req.headers['x-sms-secret'] || '', process.env.SMS_SECRET)) return res.json({ ok: false }, 401);
  let b = null;
  try {
    b = JSON.parse(rawBody(req));
  } catch (e) {
    b = null;
  }
  const text = String((b && (b.text || b.message || b.body)) || '').slice(0, 1000);
  if (!text) return res.json({ ok: false, reason: 'No text.' }, 400);
  const row = await db.createRow({ databaseId: DB(), tableId: T.sms, rowId: ID.unique(), data: { text, matched: '' } });
  const s = parseSms(text);
  let matched = false;
  if (s.tid) {
    const q = await db.listRows({ databaseId: DB(), tableId: T.pay, queries: [Query.equal('tid', [s.tid]), Query.equal('status', ['pending']), Query.limit(1)] });
    const p = q.rows[0];
    if (p && s.amount >= PRICE_PKR * 100) {
      await approveRow(db, p, 'sms');
      await db.updateRow({ databaseId: DB(), tableId: T.sms, rowId: row.$id, data: { matched: p.$id } });
      matched = true;
    }
  }
  try {
    const old = await db.listRows({ databaseId: DB(), tableId: T.sms, queries: [Query.lessThan('$createdAt', new Date(Date.now() - 30 * 864e5).toISOString()), Query.limit(25)] });
    for (const o of old.rows) await db.deleteRow({ databaseId: DB(), tableId: T.sms, rowId: o.$id });
  } catch (e) {
    /* pruning is best effort */
  }
  return res.json({ ok: true, matched });
}

async function paddleHook(db, req, res) {
  const raw = rawBody(req);
  if (!verifyPaddle(raw, req.headers['paddle-signature'], process.env.PADDLE_WEBHOOK_SECRET)) return res.json({ ok: false }, 401);
  let ev;
  try {
    ev = JSON.parse(raw);
  } catch (e) {
    return res.json({ ok: false }, 400);
  }
  if (ev.event_type !== 'transaction.completed') return res.json({ ok: true, ignored: true });
  const d = ev.data || {};
  const cd = d.custom_data || {};
  const uid = String(cd.user_id || '');
  if (!uid || !d.id) return res.json({ ok: true, ignored: true });
  const total = Number(d.details && d.details.totals && d.details.totals.total) || 0;
  let row;
  try {
    row = await db.createRow({ databaseId: DB(), tableId: T.pay, rowId: ID.unique(), data: { userId: uid, credits: 1, method: 'Card', tid: String(d.id).slice(0, 30), name: 'Card checkout', status: 'approved', currency: String(d.currency_code || 'USD').slice(0, 3), amountCents: Math.round(total), source: 'paddle' } });
  } catch (e) {
    if (code(e) === 409) return res.json({ ok: true, duplicate: true });
    throw e;
  }
  try {
    await grantCredits(db, uid, 1);
  } catch (e) {
    await db.deleteRow({ databaseId: DB(), tableId: T.pay, rowId: row.$id });
    throw e;
  }
  return res.json({ ok: true });
}

async function createCheckout(uid, b) {
  const key = process.env.PADDLE_API_KEY;
  const price = process.env.PADDLE_PRICE_CREDIT;
  if (!key || !price) return { ok: false, reason: 'Card payments are not set up yet.' };
  const base = process.env.PADDLE_ENV === 'production' ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(base + '/transactions', { method: 'POST', signal: ctl.signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ price_id: price, quantity: 1 }], custom_data: { user_id: uid } }) });
    const j = await r.json().catch(() => ({}));
    const url = j && j.data && j.data.checkout && j.data.checkout.url;
    if (!r.ok || !url) return { ok: false, reason: 'Could not start the card payment. Try again later.' };
    return { ok: true, url };
  } catch (e) {
    return { ok: false, reason: 'Could not start the card payment. Try again later.' };
  } finally {
    clearTimeout(timer);
  }
}

async function submit(db, uid, b) {
  const method = String(b.method || '');
  const tid = String(b.tid || '').trim().toUpperCase();
  const name = String(b.name || '').trim();
  if (!METHODS.includes(method) || !/^[A-Z0-9-]{6,30}$/.test(tid) || name.length < 1 || name.length > 80)
    return { ok: false, reason: 'Check the details and try again.' };
  const pend = await db.listRows({ databaseId: DB(), tableId: T.pay, queries: [Query.equal('userId', [uid]), Query.equal('status', ['pending']), Query.limit(6)] });
  if (pend.rows.length >= 5) return { ok: false, reason: 'Too many pending payments. Please wait for approval.' };
  let row;
  try {
    row = await db.createRow({ databaseId: DB(), tableId: T.pay, rowId: ID.unique(), data: { userId: uid, credits: 1, method, tid, name, status: 'pending', currency: 'PKR', amountCents: PRICE_PKR * 100, source: 'manual' } });
  } catch (e) {
    if (code(e) === 409) return { ok: false, reason: 'This Transaction ID was already submitted.' };
    throw e;
  }
  let activated = false;
  try {
    activated = await autoMatch(db, row);
  } catch (e) {
    activated = false;
  }
  return { ok: true, activated };
}

async function myPayments(db, uid) {
  const r = await db.listRows({ databaseId: DB(), tableId: T.pay, queries: [Query.equal('userId', [uid]), Query.orderDesc('$createdAt'), Query.limit(10)] });
  return { ok: true, rows: r.rows.map((x) => ({ id: x.$id, tid: x.tid, status: x.status, method: x.method, currency: x.currency || 'PKR', amountCents: x.amountCents || PRICE_PKR * 100, credits: x.credits || 1, source: x.source || 'manual', created: x.$createdAt })) };
}

async function adminDecide(db, b) {
  const id = String(b.id || '');
  const p = await db.getRow({ databaseId: DB(), tableId: T.pay, rowId: id });
  if (p.status !== 'pending') return { ok: false, reason: 'This payment was already handled.' };
  if (b.decision === 'approve') {
    await approveRow(db, p, 'admin');
    return { ok: true };
  }
  if (b.decision === 'reject') {
    await db.updateRow({ databaseId: DB(), tableId: T.pay, rowId: id, data: { status: 'rejected' } });
    return { ok: true };
  }
  return { ok: false, reason: 'Unknown decision.' };
}

// Admin: payment log (the only "log" the admin panel shows).
async function adminPayments(db, b) {
  const st = String(b.status || 'pending');
  const qs = [Query.orderDesc('$createdAt'), Query.limit(Math.min(500, Math.max(1, Number(b.limit) || 50)))];
  if (['pending', 'approved', 'rejected'].includes(st)) qs.unshift(Query.equal('status', [st]));
  const r = await db.listRows({ databaseId: DB(), tableId: T.pay, queries: qs });
  return { ok: true, rows: r.rows.map((x) => ({ id: x.$id, method: x.method, tid: x.tid, name: x.name, status: x.status, userId: x.userId, created: x.$createdAt, source: x.source || 'manual', currency: x.currency || 'PKR', amountCents: x.amountCents || PRICE_PKR * 100, credits: x.credits || 1 })) };
}

// Admin: user list, each with their account's free/credits state.
async function adminUsers(db, users, b) {
  const limit = 25;
  const offset = Math.max(0, Number(b.offset) || 0);
  const search = b.search ? String(b.search).slice(0, 60) : undefined;
  let list;
  try {
    list = await users.list({ queries: [Query.limit(limit), Query.offset(offset), Query.orderDesc('$createdAt')], search });
  } catch (e) {
    return { ok: false, reason: 'Could not list users. Give the function the users.read scope and redeploy.' };
  }
  const accts = new Map();
  if (list.users.length) {
    const r = await db.listRows({ databaseId: DB(), tableId: T.acct, queries: [Query.equal('$id', list.users.map((u) => u.$id)), Query.limit(limit)] });
    r.rows.forEach((x) => accts.set(x.$id, x));
  }
  return {
    ok: true,
    total: list.total,
    rows: list.users.map((u) => {
      const a = accts.get(u.$id);
      return { id: u.$id, name: u.name || '', email: u.email || '', phone: (u.prefs && u.prefs.phone) || '', verified: !!u.emailVerification, created: u.registration, free_used: a ? !!a.freeUsed : false, credits: a ? a.credits || 0 : 0 };
    }),
  };
}

// Admin: sponsor a user with free credits, no payment needed.
async function adminSponsor(db, b) {
  const uid = String(b.userId || '');
  const count = Math.min(1000, Math.max(1, Number(b.credits) || 1));
  if (!uid) return { ok: false, reason: 'Check the details and try again.' };
  await grantCredits(db, uid, count);
  return { ok: true };
}

// --- Browser extension login token ---
// The extension runs on other sites (Messenger, Instagram, ...) and cannot share the
// website's Appwrite session, so a signed, time-limited token is issued on the website
// (while the visitor is signed in there) and pasted once into the extension popup.
function signExtToken(uid, exp, secret) {
  return createHmac('sha256', secret).update(uid + '.' + exp).digest('hex');
}
async function extIssueToken(uid) {
  const secret = process.env.EXT_SECRET;
  if (!secret) return { ok: false, reason: 'Extension sign-in is not configured yet.' };
  const exp = Date.now() + 180 * 864e5; // 180 days
  const sig = signExtToken(uid, exp, secret);
  return { ok: true, token: uid + '.' + exp + '.' + sig };
}
// /ext-verify is the one HTTP route called straight from a browser (the extension's popup,
// origin chrome-extension://...), unlike /sms and /paddle which are server-to-server webhooks.
// A browser enforces CORS on that: without these headers on every response (including the
// OPTIONS preflight the browser sends first for a JSON POST), the request never even reaches
// this code -- it is blocked client-side, which looks like no request happened at all.
const CORS_HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type' };
async function extVerify(req, res) {
  if (String(req.method || '').toUpperCase() === 'OPTIONS') return res.send('', 204, CORS_HEADERS);
  const secret = process.env.EXT_SECRET;
  let b = null;
  try {
    b = JSON.parse(rawBody(req));
  } catch (e) {
    b = null;
  }
  const token = String((b && b.token) || '');
  const parts = token.split('.');
  if (!secret || parts.length !== 3) return res.json({ ok: false }, 200, CORS_HEADERS);
  const [uid, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!uid || !exp || Date.now() > exp) return res.json({ ok: false }, 200, CORS_HEADERS);
  const expect = signExtToken(uid, exp, secret);
  if (expect.length !== sig.length || !safeEq(expect, sig)) return res.json({ ok: false }, 200, CORS_HEADERS);
  return res.json({ ok: true }, 200, CORS_HEADERS);
}

// Creates the database, tables, columns and indexes. Safe to run again: existing things are skipped.
async function setup(db) {
  const log = [];
  const d = DB();
  const run = async (label, fn) => {
    try {
      await fn();
      log.push(label + ': created');
    } catch (e) {
      log.push(label + ': ' + (code(e) === 409 ? 'already exists' : 'NOT READY - ' + (e && e.message ? e.message : e)));
    }
  };
  const str = (t, key, size, required, xdefault) => run(t + '.' + key, () => db.createStringColumn({ databaseId: d, tableId: t, key, size, required, xdefault }));
  const int = (t, key, xdefault) => run(t + '.' + key, () => db.createIntegerColumn({ databaseId: d, tableId: t, key, required: false, xdefault: xdefault || 0 }));
  const bool = (t, key) => run(t + '.' + key, () => db.createBooleanColumn({ databaseId: d, tableId: t, key, required: false, xdefault: false }));
  // Appwrite's free plan allows one database and then refuses even to say "already exists",
  // so look first and only create when it is really missing.
  try {
    await db.get({ databaseId: d });
    log.push('database: already exists');
  } catch (e) {
    if (code(e) === 404) await run('database', () => db.create({ databaseId: d, name: 'Chat Printer' }));
    else log.push('database: NOT READY - ' + (e && e.message ? e.message : e));
  }
  for (const [id, name] of [[T.acct, 'Accounts'], [T.pay, 'Payments'], [T.sms, 'Bank SMS']])
    await run('table ' + id, () => db.createTable({ databaseId: d, tableId: id, name, permissions: [], rowSecurity: false }));
  await str(T.acct, 'userId', 36, true);
  await bool(T.acct, 'freeUsed');
  await int(T.acct, 'credits');
  await str(T.pay, 'userId', 36, true);
  await str(T.pay, 'method', 20, true);
  await str(T.pay, 'tid', 30, true);
  await str(T.pay, 'name', 80, true);
  await str(T.pay, 'status', 12, false, 'pending');
  await str(T.pay, 'currency', 3, false, 'PKR');
  await str(T.pay, 'source', 12, false, 'manual');
  await int(T.pay, 'amountCents');
  await int(T.pay, 'credits', 1);
  await str(T.sms, 'text', 1000, true);
  await str(T.sms, 'matched', 40, false, '');
  const idx = (table, key, type, col) => run('index ' + key, () => db.createIndex({ databaseId: d, tableId: table, key, type, columns: [col] }));
  await idx(T.pay, 'tid_unique', TablesDBIndexType.Unique, 'tid');
  await idx(T.pay, 'user_idx', TablesDBIndexType.Key, 'userId');
  await idx(T.pay, 'status_idx', TablesDBIndexType.Key, 'status');
  const ready = log.every((l) => !l.includes('NOT READY'));
  return { ok: true, ready, log, note: ready ? 'Setup complete.' : 'Some items are still being created. Wait about a minute and press the button again.' };
}

export const makeHandler = (db, users) => async ({ req, res, error }) => {
  const method = String(req.method || '').toUpperCase();
  if (req.path === '/ext-verify' && (method === 'POST' || method === 'OPTIONS')) {
    try {
      return await extVerify(req, res);
    } catch (e) {
      error(String((e && e.stack) || e));
      return res.json({ ok: false }, 500, CORS_HEADERS);
    }
  }
  if (method === 'POST' && (req.path === '/sms' || req.path === '/paddle')) {
    try {
      if (req.path === '/sms') return await smsHook(db, req, res);
      return await paddleHook(db, req, res);
    } catch (e) {
      error(String((e && e.stack) || e));
      return res.json({ ok: false }, 500);
    }
  }
  const uid = req.headers['x-appwrite-user-id'];
  if (!uid) return res.json({ ok: false, reason: 'Please sign in first.' });
  let b = {};
  try {
    b = req.bodyJson || (req.body ? JSON.parse(req.body) : {});
  } catch (e) {
    return res.json({ ok: false, reason: 'Bad request.' });
  }
  const admin = !!process.env.ADMIN_USER_ID && uid === process.env.ADMIN_USER_ID;
  try {
    switch (b.action) {
      case 'status':
        try {
          return res.json(await status(db, uid, admin));
        } catch (e) {
          // Before the first setup the tables do not exist; the owner still needs to see the Admin box.
          if (admin && code(e) === 404) return res.json({ ok: true, free_used: false, credits: 0, is_admin: true, setup_needed: true });
          throw e;
        }
      case 'begin': return res.json(await begin(db, uid, Number(b.size)));
      case 'commit': return res.json(await commit(db, uid, String(b.mode || '')));
      case 'submit_payment': return res.json(await submit(db, uid, b));
      case 'my_payments': return res.json(await myPayments(db, uid));
      case 'create_checkout': return res.json(await createCheckout(uid, b));
      case 'ext_issue_token': return res.json(await extIssueToken(uid));
      case 'admin_pending': return res.json(admin ? await adminPayments(db, { status: 'pending' }) : NOPE);
      case 'admin_payments': return res.json(admin ? await adminPayments(db, b) : NOPE);
      case 'admin_users': return res.json(admin ? await adminUsers(db, users, b) : NOPE);
      case 'admin_sponsor': return res.json(admin ? await adminSponsor(db, b) : NOPE);
      case 'admin_decide': return res.json(admin ? await adminDecide(db, b) : NOPE);
      case 'admin_setup': return res.json(admin ? await setup(db) : NOPE);
      default: return res.json({ ok: false, reason: 'Unknown action.' });
    }
  } catch (e) {
    error(String((e && e.stack) || e));
    if (code(e) === 404) return res.json({ ok: false, reason: 'The database is not set up yet.' });
    return res.json({ ok: false, reason: 'Server error. Try again.' });
  }
};

export default async (ctx) => {
  const client = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(process.env.API_KEY || ctx.req.headers['x-appwrite-key']);
  return makeHandler(new TablesDB(client), new Users(client))(ctx);
};
