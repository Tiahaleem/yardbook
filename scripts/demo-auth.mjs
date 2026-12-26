// DEMO AND TESTS ONLY. A small stand-in for Supabase login, so you can try the
// app without an online account. It only listens on this computer. The real app
// uses Supabase, and nothing in apps/ depends on this file.
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SignJWT, exportJWK, exportPKCS8, generateKeyPair, importPKCS8, jwtVerify } from 'jose';

export async function startDemoAuth({ port = 54321, file = null, confirmEmail = false } = {}) {
  const issuer = `http://127.0.0.1:${port}/auth/v1`;
  const store = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  let privateKey, jwk;
  if (store) {
    privateKey = await importPKCS8(store.key, 'ES256', { extractable: true });
    jwk = store.jwk;
  } else {
    const pair = await generateKeyPair('ES256', { extractable: true });
    privateKey = pair.privateKey;
    jwk = { ...(await exportJWK(pair.publicKey)), kid: randomUUID(), alg: 'ES256', use: 'sig' };
  }
  const users = new Map((store?.users ?? []).map((u) => [u.email, u]));
  const refresh = new Map(Object.entries(store?.refresh ?? {}));
  const key = await exportPKCS8(privateKey);
  const save = () => {
    if (!file) return;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ key, jwk, users: [...users.values()], refresh: Object.fromEntries(refresh) }));
  };

  const publicUser = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email,
    email_confirmed_at: u.created_at, created_at: u.created_at, updated_at: u.created_at,
    app_metadata: { provider: u.provider ?? 'email', providers: [u.provider ?? 'email'] },
    user_metadata: u.name ? { full_name: u.name, name: u.name, email: u.email } : {}, identities: [] });
  // Practice "Google": one-time codes waiting to be swapped for a session (PKCE, like Supabase).
  const codes = new Map();
  // Practice mailbox: the demo sends no real emails, so they are listed at /mail instead.
  const mail = [];
  // Practice Paystack: payments waiting, paid or abandoned.
  const payments = new Map();
  const codeLink = (back, email, challenge, method, kind) => {
    const code = randomUUID();
    codes.set(code, { email, challenge, method: String(method ?? '').toLowerCase(), kind, until: Date.now() + 60 * 60_000 });
    const target = new URL(back);
    target.searchParams.set('code', code);
    return target.href;
  };
  const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const page = (res, html) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(html); };

  async function session(u) {
    const expires_at = Math.floor(Date.now() / 1000) + 3600;
    const access_token = await new SignJWT({ email: u.email, role: 'authenticated', is_anonymous: false })
      .setProtectedHeader({ alg: 'ES256', kid: jwk.kid, typ: 'JWT' })
      .setSubject(u.id).setIssuer(issuer).setAudience('authenticated').setIssuedAt().setExpirationTime(expires_at)
      .sign(privateKey);
    const refresh_token = randomBytes(24).toString('base64url');
    refresh.set(refresh_token, u.email);
    save();
    return { access_token, refresh_token, token_type: 'bearer', expires_in: 3600, expires_at, user: publicUser(u) };
  }

  const hash = (password, salt) => scryptSync(password, salt, 32).toString('hex');

  const server = createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*',
        'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
        'x-supabase-api-version': '2024-01-01' });
      res.end(body === null ? '' : JSON.stringify(body));
    };
    const fail = (status, code, message) => send(status, { code, message, error_code: code, msg: message });
    try {
      if (req.method === 'OPTIONS') return send(204, null);
      const url = new URL(req.url, issuer);
      let raw = '';
      for await (const chunk of req) raw += chunk;
      let body = {};
      if (raw && !String(req.headers['content-type'] ?? '').includes('form-urlencoded')) body = JSON.parse(raw);
      const route = `${req.method} ${url.pathname.replace('/auth/v1', '')}`;

      // ---- Practice Paystack (demo and tests only) ----
      if (url.pathname.startsWith('/paystack/')) {
        const ps = (status, data) => send(status, data);
        const authorised = req.headers.authorization === 'Bearer sk_test_demo';
        if (route === 'POST /paystack/transaction/initialize') {
          if (!authorised) return ps(401, { status: false, message: 'Invalid key' });
          const reference = String(body.reference ?? randomUUID());
          if (payments.has(reference)) return ps(400, { status: false, message: 'Duplicate Transaction Reference' });
          const back = new URL(String(body.callback_url));
          payments.set(reference, { reference, amount: Number(body.amount), email: String(body.email), callback: back.href, status: 'pending' });
          return ps(200, { status: true, message: 'Authorization URL created', data: {
            authorization_url: `${back.origin}/demo-login/paystack/checkout/${encodeURIComponent(reference)}`, access_code: randomUUID(), reference } });
        }
        const verify = url.pathname.match(/^\/paystack\/transaction\/verify\/(.+)$/);
        if (req.method === 'GET' && verify) {
          if (!authorised) return ps(401, { status: false, message: 'Invalid key' });
          const p = payments.get(decodeURIComponent(verify[1]));
          if (!p) return ps(404, { status: false, message: 'Transaction reference not found' });
          return ps(200, { status: true, message: 'Verification successful', data: { status: p.status === 'pending' ? 'abandoned' : p.status,
            reference: p.reference, amount: p.amount, currency: 'NGN', channel: p.channel ?? null, paid_at: p.paidAt ?? null, customer: { email: p.email } } });
        }
        const checkout = url.pathname.match(/^\/paystack\/checkout\/([^/]+)(\/pay|\/cancel)?$/);
        if (checkout) {
          const p = payments.get(decodeURIComponent(checkout[1]));
          if (!p) return fail(404, 'not_found', 'No such payment');
          if (req.method === 'POST') {
            if (p.status === 'pending') {
              if (checkout[2] === '/pay') Object.assign(p, { status: 'success', channel: new URLSearchParams(raw).get('channel') || 'card', paidAt: new Date().toISOString() });
              else p.status = 'abandoned';
            }
            const back = new URL(p.callback);
            back.searchParams.set('trxref', p.reference);
            back.searchParams.set('reference', p.reference);
            res.writeHead(303, { location: back.href, 'cache-control': 'no-store' });
            return res.end();
          }
          const naira = `₦${(p.amount / 100).toLocaleString('en-NG', { minimumFractionDigits: p.amount % 100 ? 2 : 0 })}`;
          return page(res, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Practice Paystack</title>
<style>body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#f3f4f6;color:#111;display:grid;place-items:center;min-height:100vh}
main{width:min(420px,calc(100vw - 32px));background:#fff;border-radius:16px;padding:28px;box-shadow:0 1px 3px rgba(0,0,0,.15)}
h1{font-size:15px;color:#6b7280;margin:0;font-weight:600}.amount{font-size:32px;font-weight:700;margin:4px 0 2px}p{margin:0 0 18px;color:#6b7280}
label{display:flex;gap:10px;align-items:center;padding:12px;border:1px solid #e5e7eb;border-radius:10px;margin-top:8px}
button{margin-top:18px;width:100%;height:50px;border:0;border-radius:10px;background:#0ba4db;color:#fff;font:inherit;font-weight:700;cursor:pointer}
.cancel{background:none;color:#6b7280;margin-top:6px}.note{margin-top:18px;padding:10px 12px;border-radius:8px;background:#fef7e0;color:#5c4400;font-size:14px}</style></head>
<body><main><h1>${escape(p.email)}</h1><div class="amount">${escape(naira)}</div><p>Practice Paystack checkout</p>
<form method="post" action="${escape(encodeURIComponent(p.reference))}/pay"><fieldset style="border:0;padding:0;margin:0"><legend>Pay with</legend>
<label><input type="radio" name="channel" value="card" checked> Card</label><label><input type="radio" name="channel" value="bank_transfer"> Bank transfer</label><label><input type="radio" name="channel" value="ussd"> USSD</label></fieldset>
<button>Pay ${escape(naira)}</button></form>
<form method="post" action="${escape(encodeURIComponent(p.reference))}/cancel"><button class="cancel">Cancel payment</button></form>
<p class="note">Practice page for the demo only. No money moves. The live app opens the real Paystack here.</p></main></body></html>`);
        }
        return ps(404, { status: false, message: 'Not part of practice Paystack' });
      }

      if (route === 'GET /.well-known/jwks.json') return send(200, { keys: [jwk] });
      if (route === 'GET /authorize') {
        // The real app sends people to Google here. The demo shows a practice page instead.
        const back = url.searchParams.get('redirect_to') ?? '';
        if (url.searchParams.get('provider') !== 'google' || !/^https?:\/\//.test(back)) return fail(400, 'bad_request', 'Bad request');
        const challenge = url.searchParams.get('code_challenge') ?? '';
        const method = (url.searchParams.get('code_challenge_method') ?? '').toLowerCase();
        return page(res, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Practice Google sign-in</title>
<style>body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#f1f3f4;color:#202124;display:grid;place-items:center;min-height:100vh}
main{width:min(400px,calc(100vw - 32px));background:#fff;border-radius:16px;padding:32px;box-shadow:0 1px 3px rgba(0,0,0,.2)}
h1{font-size:24px;font-weight:500;margin:12px 0 4px}p{margin:0 0 20px;color:#5f6368}label{display:block;font-size:14px;font-weight:600;margin:14px 0 6px}
input{width:100%;box-sizing:border-box;height:48px;padding:0 12px;border:1px solid #c4c7c5;border-radius:8px;font:inherit}
button{margin-top:22px;width:100%;height:48px;border:0;border-radius:24px;background:#0b57d0;color:#fff;font:inherit;font-weight:600;cursor:pointer}
.note{margin-top:18px;padding:10px 12px;border-radius:8px;background:#fef7e0;color:#5c4400;font-size:14px}</style></head>
<body><main><svg width="28" height="28" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M47 24.6c0-1.6-.2-3.1-.4-4.6H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 7.2-10.4 7.2-17.6z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-8-6.2C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.8l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-8 6.2C6.5 42.6 14.6 48 24 48z"/></svg>
<h1>Choose an account</h1><p>to continue to Yardbook</p>
<form method="post" action="google"><input type="hidden" name="redirect_to" value="${escape(back)}"><input type="hidden" name="challenge" value="${escape(challenge)}"><input type="hidden" name="method" value="${escape(method)}">
<label for="n">Your name</label><input id="n" name="name" required autocomplete="name" value="Bayo Adeyemi">
<label for="e">Gmail address</label><input id="e" name="email" type="email" required autocomplete="email" placeholder="you@gmail.com">
<button>Continue</button></form>
<p class="note">Practice page for the demo only. The live app opens the real Google sign-in here. No password is needed.</p></main></body></html>`);
      }
      if (route === 'POST /google') {
        const form = new URLSearchParams(raw);
        const email = String(form.get('email') ?? '').trim().toLowerCase();
        const back = String(form.get('redirect_to') ?? '');
        if (!email.includes('@') || !/^https?:\/\//.test(back)) return fail(400, 'bad_request', 'Bad request');
        let user = users.get(email);
        if (!user) {
          user = { id: randomUUID(), email, provider: 'google', name: String(form.get('name') ?? '').trim().slice(0, 120),
            salt: randomBytes(16).toString('hex'), hash: randomBytes(32).toString('hex'), created_at: new Date().toISOString() };
          users.set(email, user);
          save();
        }
        const code = randomUUID();
        codes.set(code, { email, challenge: String(form.get('challenge') ?? ''), method: String(form.get('method') ?? ''), until: Date.now() + 5 * 60_000 });
        const target = new URL(back);
        target.searchParams.set('code', code);
        res.writeHead(303, { location: target.href, 'cache-control': 'no-store' });
        return res.end();
      }
      if (route === 'POST /signup') {
        const email = String(body.email ?? '').trim().toLowerCase();
        if (users.has(email)) return fail(422, 'user_already_exists', 'User already registered');
        if (String(body.password ?? '').length < 10) return fail(422, 'weak_password', 'Password is too short');
        const salt = randomBytes(16).toString('hex');
        const user = { id: randomUUID(), email, salt, hash: hash(body.password, salt), created_at: new Date().toISOString() };
        users.set(email, user);
        if (confirmEmail) {
          // Like Supabase with "Confirm email" on: no session until the link in the email is opened.
          user.unconfirmed = true;
          save();
          const back = url.searchParams.get('redirect_to') ?? '';
          mail.unshift({ to: email, subject: 'Confirm your email', link: codeLink(back, email, body.code_challenge, body.code_challenge_method, 'signup'), at: new Date().toISOString() });
          return send(200, publicUser(user));
        }
        return send(200, await session(user));
      }
      if (route === 'POST /recover') {
        // Always answers the same way, so nobody can find out which emails have accounts.
        const email = String(body.email ?? '').trim().toLowerCase();
        const back = url.searchParams.get('redirect_to') ?? '';
        if (users.has(email) && /^https?:\/\//.test(back)) {
          mail.unshift({ to: email, subject: 'Reset your password', link: codeLink(back, email, body.code_challenge, body.code_challenge_method, 'recovery'), at: new Date().toISOString() });
        }
        return send(200, {});
      }
      if (route === 'PUT /user') {
        const { payload } = await jwtVerify((req.headers.authorization ?? '').slice(7), privateKeyToPublic(), { issuer });
        const user = [...users.values()].find((u) => u.id === payload.sub);
        if (!user) return fail(401, 'no_authorization', 'Not signed in');
        if (body.password !== undefined) {
          if (String(body.password).length < 10) return fail(422, 'weak_password', 'Password is too short');
          user.salt = randomBytes(16).toString('hex');
          user.hash = hash(String(body.password), user.salt);
          save();
        }
        return send(200, publicUser(user));
      }
      if (route === 'GET /mail') {
        const rows = mail.map((m) => `<li><b>${escape(m.subject)}</b><small>To ${escape(m.to)} · ${escape(new Date(m.at).toLocaleTimeString('en-GB'))}</small><a href="${escape(m.link)}">Open the link</a></li>`).join('');
        return page(res, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Practice mailbox</title>
<style>body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#f5f7fb;color:#0f172a}main{max-width:560px;margin:0 auto;padding:32px 16px}
h1{font-size:26px;margin:0 0 4px}p{color:#5a6478;margin:0 0 20px}ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}
li{background:#fff;border:1px solid #e3e7f0;border-radius:14px;padding:16px;display:grid;gap:4px}small{color:#5a6478}
a{justify-self:start;margin-top:6px;padding:10px 16px;border-radius:10px;background:#2f5bea;color:#fff;text-decoration:none;font-weight:600}</style></head>
<body><main><h1>Practice mailbox</h1><p>The demo sends no real emails. Emails it would have sent show here, newest first. Refresh after asking for one.</p>
<ul>${rows || '<li>No emails yet.</li>'}</ul></main></body></html>`);
      }
      if (route === 'POST /token') {
        if (url.searchParams.get('grant_type') === 'pkce') {
          const waiting = codes.get(String(body.auth_code ?? ''));
          codes.delete(String(body.auth_code ?? ''));
          const verifier = String(body.code_verifier ?? '');
          const expected = waiting?.method === 's256' ? createHash('sha256').update(verifier).digest('base64url') : verifier;
          if (!waiting || waiting.until < Date.now() || !verifier || expected !== waiting.challenge) {
            return fail(400, 'flow_state_not_found', 'Invalid flow state, no valid flow state found');
          }
          const who = users.get(waiting.email);
          if (who.unconfirmed) { delete who.unconfirmed; save(); }
          return send(200, await session(who));
        }
        if (url.searchParams.get('grant_type') === 'refresh_token') {
          const email = refresh.get(body.refresh_token);
          if (!email) return fail(400, 'refresh_token_not_found', 'Invalid Refresh Token');
          refresh.delete(body.refresh_token);
          return send(200, await session(users.get(email)));
        }
        const user = users.get(String(body.email ?? '').trim().toLowerCase());
        const attempt = Buffer.from(hash(String(body.password ?? ''), user?.salt ?? 'none'), 'hex');
        if (!user || !timingSafeEqual(attempt, Buffer.from(user.hash, 'hex'))) {
          return fail(400, 'invalid_credentials', 'Invalid login credentials');
        }
        if (user.unconfirmed) return fail(400, 'email_not_confirmed', 'Email not confirmed');
        return send(200, await session(user));
      }
      if (route === 'GET /user') {
        const { payload } = await jwtVerify((req.headers.authorization ?? '').slice(7), privateKeyToPublic(), { issuer });
        return send(200, publicUser([...users.values()].find((u) => u.id === payload.sub)));
      }
      if (route === 'POST /logout') return send(204, null);
      return fail(404, 'not_found', 'Not part of the demo login');
    } catch {
      return fail(400, 'bad_request', 'Bad request');
    }
  });
  const privateKeyToPublic = () => jwk;
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return { issuer, url: `http://127.0.0.1:${port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
