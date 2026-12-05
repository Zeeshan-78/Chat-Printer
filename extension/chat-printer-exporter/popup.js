const $ = (id) => document.getElementById(id);
const defaults = { format: 'html', media: 'no', theme: 'cp-light', autoScroll: true, me: 'Me', other: '' };

// Set this to match the Appwrite Function's own domain (Function -> Domains in the Appwrite
// console), the same address used for the SMS and Paddle webhooks in docs/SETUP.md. is the great
const VERIFY_URL = 'https://chat-printer.sgp.appwrite.run/ext-verify';
const DAY = 86400000;

function setStatus(text, ok) {
  const s = $('status');
  s.textContent = text;
  s.className = ok ? 'ok' : '';
}

function readForm() {
  return {
    format: $('format').value,
    media: $('media').value,
    theme: $('theme').value,
    autoScroll: $('autoScroll').checked,
    me: $('me').value.trim() || 'Me',
    other: $('other').value.trim()
  };
}

async function send(action, extra = {}) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return new Promise((resolve) => {
    if (!tab) return resolve({ ok: false, error: 'No active tab.' });
    chrome.tabs.sendMessage(tab.id, { action, ...extra }, (res) => {
      if (chrome.runtime.lastError || !res) {
        resolve({
          ok: false,
          error:
            'Extension is not active on this page. Refresh the page (F5) and try again. ' +
            'Supported: Messenger, Facebook, Instagram, X, Telegram Web, LinkedIn, Discord.'
        });
      } else resolve(res);
    });
  });
}

function initApp() {
  chrome.storage.local.get('opts', ({ opts }) => {
    const o = { ...defaults, ...(opts || {}) };
    $('format').value = o.format;
    $('media').value = o.media;
    $('theme').value = o.theme;
    $('autoScroll').checked = o.autoScroll;
    $('me').value = o.me === 'Me' ? '' : o.me;
    $('other').value = o.other;
  });

  $('detect').onclick = async () => {
    setStatus('Checking...');
    const r = await send('detect');
    if (!r.ok) return setStatus(r.error);
    setStatus(
      `Found ${r.messages} messages (${r.rows} rows, ${r.mode}). Green outlines on the page show what will be exported.`,
      true
    );
  };

  $('pick').onclick = async () => {
    const r = await send('pick');
    if (!r.ok) return setStatus(r.error);
    window.close(); // let the user click on the page
  };

  $('start').onclick = async () => {
    const f = readForm();
    chrome.storage.local.set({ opts: f });
    const r = await send('start', {
      options: {
        format: f.format,
        withMedia: f.media === 'yes',
        theme: f.theme,
        autoScroll: f.autoScroll,
        me: f.me,
        other: f.other
      }
    });
    if (!r.ok) return setStatus(r.error);
    window.close(); // progress is shown on the page itself
  };

  $('signout').onclick = () => {
    chrome.storage.local.remove(['extKey', 'extVerifiedAt'], showGate);
  };
}

let appInited = false;
function showApp() {
  $('gate').hidden = true;
  $('app').hidden = false;
  if (!appInited) {
    appInited = true;
    initApp();
  }
}
function showGate(message) {
  $('app').hidden = true;
  $('gate').hidden = false;
  $('gatestatus').textContent = message || '';
}

// Returns { ok, detail } where detail is empty on success and otherwise the exact reason,
// shown straight in the popup -- so a failure is readable without opening DevTools at all.
async function verifyKey(token) {
  let r;
  try {
    r = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token })
    });
  } catch (e) {
    const msg = String((e && e.message) || e);
    console.error('Chat Printer: could not reach', VERIFY_URL, e);
    return { ok: false, detail: `Could not reach ${VERIFY_URL} (${msg}). Check the address and your internet connection.` };
  }
  if (!r.ok) {
    const body = await r.text().catch(() => '');
    return { ok: false, detail: `Server replied with an error (HTTP ${r.status}).${body ? ' ' + body.slice(0, 200) : ''}` };
  }
  let j;
  try {
    j = await r.json();
  } catch (e) {
    return { ok: false, detail: 'Server replied, but not with the expected format. The function may be misconfigured.' };
  }
  if (!j || j.ok !== true) return { ok: false, detail: 'That key is not valid or has expired. Get a new one from your account page.' };
  return { ok: true, detail: '' };
}

$('verify').onclick = async () => {
  const token = $('extkey').value.trim();
  if (!token) { $('gatestatus').textContent = 'Paste your extension key first.'; return; }
  $('gatestatus').textContent = 'Checking...';
  const r = await verifyKey(token);
  if (!r.ok) { $('gatestatus').textContent = r.detail; return; }
  chrome.storage.local.set({ extKey: token, extVerifiedAt: Date.now() }, () => showApp());
};

// On open: trust a key verified in the last 24 hours without another network call;
// otherwise re-check it once (the key itself is valid for months, this just catches a
// revoked or expired one promptly) before letting the export form run.
chrome.storage.local.get(['extKey', 'extVerifiedAt'], async ({ extKey, extVerifiedAt }) => {
  if (!extKey) return showGate();
  if (extVerifiedAt && Date.now() - extVerifiedAt < DAY) return showApp();
  const r = await verifyKey(extKey);
  if (r.ok) { chrome.storage.local.set({ extVerifiedAt: Date.now() }); showApp(); }
  else if (r.detail.startsWith('Could not reach')) showApp(); // don't lock the user out just because the check itself failed to reach the server
  else { chrome.storage.local.remove(['extKey', 'extVerifiedAt']); showGate('Your sign-in expired. Paste a fresh key.'); }
});
