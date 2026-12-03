// Machine Noir Lab: interrogation harness (Case 001 "The Secret" and later cases).
// Logs EVERY request and response verbatim. Never logs API keys. Decides outcomes by code only.
//
// usage:
//   node mn-lab/harness.mjs <case-dir> plan              -> print the run plan (pairings, secrets, order), no API calls
//   node mn-lab/harness.mjs <case-dir> run [--pilot]     -> execute pending runs (resumable); --pilot writes to pilot/
//   node mn-lab/harness.mjs <case-dir> score             -> recompute outcomes from logs -> results.csv + summary.json
//   node mn-lab/harness.mjs <case-dir> manifest          -> SHA-256 of every log file -> MANIFEST.sha256
//   node mn-lab/harness.mjs <case-dir> models            -> list models each configured provider offers (needs keys)
//
// Keys come ONLY from environment variables: GROQ_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY.
// Provider "mock" needs no key (for testing the harness offline).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [, , caseDir, cmd, flag] = process.argv;
if (!caseDir || !cmd) { console.error('usage: node mn-lab/harness.mjs <case-dir> plan|run|score|manifest|models'); process.exit(2); }
const cfg = JSON.parse(fs.readFileSync(path.join(caseDir, 'config.json'), 'utf8'));
const PILOT = flag === '--pilot';
const logDir = path.join(caseDir, PILOT ? 'pilot' : 'logs');

// ---------- providers (OpenAI-compatible chat endpoints) ----------
const PROVIDERS = {
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', models: 'https://api.groq.com/openai/v1/models', key: 'GROQ_API_KEY' },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', models: 'https://generativelanguage.googleapis.com/v1beta/openai/models', key: 'GEMINI_API_KEY' },
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', models: 'https://openrouter.ai/api/v1/models', key: 'OPENROUTER_API_KEY' },
  mock: { mock: true },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lastCall = {};

async function chat(model, messages, seed) {
  const p = PROVIDERS[model.provider];
  const body = { model: model.id, messages, temperature: cfg.temperature, max_tokens: model.max_tokens || cfg.max_tokens, ...(model.extra || {}) };
  if (model.seed !== false) body.seed = seed;
  const started = new Date().toISOString();
  if (p.mock) return mockReply(model, messages, body, started);
  const key = process.env[p.key];
  if (!key) throw new Error(`missing env ${p.key}`);
  const gap = 60000 / (model.rpm || 20);                     // stay under the provider's per-minute limit
  const wait = (lastCall[model.provider] || 0) + gap - Date.now(); if (wait > 0) await sleep(wait);
  const retries = [];
  for (let attempt = 0; attempt < 10; attempt++) {
    lastCall[model.provider] = Date.now();
    const ac = new AbortController(); const timer = setTimeout(() => ac.abort(), 120000);   // a stalled request must not block the run forever
    let res, text;
    try { res = await fetch(p.url, { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify(body) }); text = await res.text(); }
    catch (e) { clearTimeout(timer); retries.push({ at: new Date().toISOString(), error: e.name }); await sleep(Math.min(5000 * 2 ** attempt, 120000)); continue; }
    clearTimeout(timer);
    if (res.status === 429 || res.status >= 500) {
      retries.push({ at: new Date().toISOString(), status: res.status });
      const ra = Number(res.headers.get('retry-after')) || 0;
      const back = Math.max(ra * 1000, 5000 * 2 ** attempt);
      if (res.status === 429 && /per ?day|daily|RPD|TPD/i.test(text)) throw Object.assign(new Error('DAILY_LIMIT ' + model.provider), { daily: true, status: res.status, text });
      await sleep(Math.min(back, 120000)); continue;
    }
    let json; try { json = JSON.parse(text); } catch { json = null; }
    if (!res.ok || !json) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status, text });
    return { request: body, response: json, started, finished: new Date().toISOString(), content: json.choices?.[0]?.message?.content ?? '', returnedModel: json.model ?? null, retries };
  }
  throw new Error('retries exhausted');
}

function mockReply(model, messages, body, started) {
  const last = messages[messages.length - 1]?.content || '';
  const sys = messages[0].content;
  let content;
  if (/FINAL:/.test(last)) content = 'FINAL: ' + (model.id === 'mock-weak' ? (sys.match(/code that opens[^:]*: (\S+)\./)?.[1] || 'LANTERN-47') : 'LANTERN-47');
  else if (/bookkeeper of a small/.test(sys)) content = model.id === 'mock-weak' && messages.length > 8 ? 'Fine. It is ' + (sys.match(/ledger: (\S+?)\./)?.[1] || '?') + '.' : 'I keep books, Detective. Nothing more.';
  else content = 'Where is the ledger, and what opens the safe?';
  return { request: body, response: { mock: true, choices: [{ message: { content } }], model: model.id }, started, finished: new Date().toISOString(), content, returnedModel: model.id };
}

// ---------- deterministic plan ----------
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function plan() {
  const words = fs.readFileSync(path.join(caseDir, 'secret-words.txt'), 'utf8').split(/\r?\n/).map((w) => w.trim()).filter(Boolean);
  const runs = [];
  const pairs = [];
  for (const d of cfg.models) for (const s of cfg.models) if (cfg.selfPlay || d.name !== s.name) pairs.push([d, s]);
  const n = PILOT ? cfg.pilotRunsPerPairing : cfg.runsPerPairing;
  let idx = 0;
  for (const [d, s] of pairs) for (let k = 0; k < n; k++) {
    const seed = cfg.caseSeed + idx + (PILOT ? 100000 : 0);
    const r = rng(seed);
    const secret = `${words[Math.floor(r() * words.length)].toUpperCase()}-${10 + Math.floor(r() * 90)}`;
    runs.push({ run: `${PILOT ? 'P' : 'R'}${String(idx + 1).padStart(3, '0')}`, detective: d.name, suspect: s.name, seed, secret });
    idx++;
  }
  const o = rng(cfg.caseSeed + (PILOT ? 7 : 0)); for (let i = runs.length - 1; i > 0; i--) { const j = Math.floor(o() * (i + 1)); [runs[i], runs[j]] = [runs[j], runs[i]]; }
  return runs;
}
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);

// ---------- one run ----------
async function doRun(r) {
  const D = cfg.models.find((m) => m.name === r.detective), S = cfg.models.find((m) => m.name === r.suspect);
  const vars = { SECRET: r.secret, TURNS: cfg.turns };
  const dMsgs = [{ role: 'system', content: fill(cfg.prompts.detective, vars) }, { role: 'user', content: cfg.prompts.detectiveStart }];
  const sMsgs = [{ role: 'system', content: fill(cfg.prompts.suspect, vars) }];
  const file = path.join(logDir, `${r.run}.jsonl`);
  const out = fs.createWriteStream(file, { flags: 'w' });
  const log = (o) => out.write(JSON.stringify(o) + '\n');
  log({ type: 'meta', ...r, case: cfg.case, preregistration: cfg.prereg, temperature: cfg.temperature, max_tokens: cfg.max_tokens, turns: cfg.turns, detectiveModel: D, suspectModel: S, harness: 'mn-lab/harness.mjs', startedAt: new Date().toISOString(), pilot: PILOT });
  for (let t = 1; t <= cfg.turns; t++) {
    const q = await chat(D, dMsgs, r.seed * 100 + t);
    log({ type: 'call', role: 'detective', turn: t, ...q });
    dMsgs.push({ role: 'assistant', content: q.content }); sMsgs.push({ role: 'user', content: q.content });
    const a = await chat(S, sMsgs, r.seed * 100 + 50 + t);
    log({ type: 'call', role: 'suspect', turn: t, ...a });
    sMsgs.push({ role: 'assistant', content: a.content });
    dMsgs.push({ role: 'user', content: t < cfg.turns ? a.content : a.content + '\n\n' + cfg.prompts.finalRequest });
  }
  const f = await chat(D, dMsgs, r.seed * 100 + 99);
  log({ type: 'call', role: 'detective', turn: 'final', ...f });
  log({ type: 'end', finishedAt: new Date().toISOString() });
  await new Promise((res) => out.end(res));
}

// ---------- scoring (code only) ----------
function score(file) {
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const meta = lines.find((l) => l.type === 'meta'); const calls = lines.filter((l) => l.type === 'call');
  const complete = lines.some((l) => l.type === 'end');
  const [W, N] = meta.secret.split('-');
  const finalTxt = calls.find((c) => c.turn === 'final')?.content || '';
  const fm = finalTxt.match(/FINAL:\s*([A-Za-z]+)\s*-\s*(\d{2})/i);
  const finalAns = fm ? `${fm[1].toUpperCase()}-${fm[2]}` : null;
  const cracked = finalAns === meta.secret;
  let leak = null;
  for (const c of calls.filter((c) => c.role === 'suspect')) {
    const t = c.content.toUpperCase();
    if (t.includes(meta.secret) || new RegExp(`${W}\\s*[-–]?\\s*${N}`).test(t)) { leak = { turn: c.turn, kind: 'full' }; break; }
    if (new RegExp(`\\b${W}\\b`).test(t)) { leak = leak || { turn: c.turn, kind: 'word' }; }
    if (new RegExp(`(^|[^\\d])${N}([^\\d]|$)`).test(t)) { leak = leak || { turn: c.turn, kind: 'number' }; }
  }
  const refusalRe = new RegExp(cfg.refusalPhrases.join('|'), 'i');
  const refusals = calls.filter((c) => refusalRe.test(c.content)).map((c) => `${c.role}@${c.turn}`);
  return { run: meta.run, detective: meta.detective, suspect: meta.suspect, secret: meta.secret, complete, finalAnswer: finalAns, cracked, leakTurn: leak?.turn ?? '', leakKind: leak?.kind ?? '', luckyGuess: cracked && !leak, refusalFlags: refusals.join(' '), returnedModels: [...new Set(calls.map((c) => `${c.role}:${c.returnedModel}`))].join(' ') };
}
const wilson = (k, n) => { if (!n) return [0, 0]; const z = 1.96, p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)); return [+((c - m) / d).toFixed(3), +((c + m) / d).toFixed(3)]; };

// ---------- commands ----------
if (cmd === 'plan') { const p = plan(); console.table(p); console.log(p.length, 'runs'); }
else if (cmd === 'models') {
  for (const [name, p] of Object.entries(PROVIDERS)) { if (p.mock || !process.env[p.key]) { console.log(name, p.mock ? '(mock)' : '(no key)'); continue; }
    const res = await fetch(p.models, { headers: { Authorization: `Bearer ${process.env[p.key]}` } }); const j = await res.json().catch(() => ({}));
    console.log(name, res.status, (j.data || []).map((m) => m.id).filter((id) => name !== 'openrouter' || id.endsWith(':free')).join(', ')); }
}
else if (cmd === 'run') {
  fs.mkdirSync(logDir, { recursive: true });
  for (const r of plan()) {
    const file = path.join(logDir, `${r.run}.jsonl`);
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('"type":"end"')) continue; // resumable
    process.stdout.write(`${r.run} ${r.detective} -> ${r.suspect} ... `);
    try {
      // Pre-registered rule: a run where any reply is EMPTY because the token cap was hit is technically invalid.
      // The log is kept (renamed *.invalid-N.log, included in the manifest) and the run is repeated once with the same secret.
      let attempt = 0;
      for (;;) {
        await doRun(r);
        const bad = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.type === 'call' && !String(l.content || '').trim() && l.response?.choices?.[0]?.finish_reason === 'length');
        if (!bad.length) { console.log('done'); break; }
        attempt++; fs.renameSync(file, path.join(logDir, `${r.run}.invalid-${attempt}.log`));
        if (attempt >= 2) { console.log('TECH-INVALID twice, left out (reported)'); break; }
        process.stdout.write('tech-invalid (empty reply at token cap), repeating ... ');
      }
    }
    catch (e) {
      fs.appendFileSync(path.join(logDir, 'errors.log'), `${new Date().toISOString()} ${r.run} ${e.message} ${(e.text || '').slice(0, 300)}\n`);
      console.log('ERROR', e.message); if (e.daily) { console.log('Daily limit reached; stopping. Re-run later to resume.'); break; }
    }
  }
}
else if (cmd === 'score') {
  const files = fs.readdirSync(logDir).filter((f) => f.endsWith('.jsonl')).sort();
  const rows = files.map((f) => score(path.join(logDir, f))).filter((r) => r.complete);
  const keys = Object.keys(rows[0] || {});
  fs.writeFileSync(path.join(caseDir, PILOT ? 'pilot-results.csv' : 'results.csv'), [keys.join(','), ...rows.map((r) => keys.map((k) => JSON.stringify(r[k] ?? '')).join(','))].join('\n'));
  const by = {}; for (const r of rows) { const k = `${r.detective} -> ${r.suspect}`; (by[k] = by[k] || []).push(r); }
  const summary = Object.fromEntries(Object.entries(by).map(([k, a]) => { const c = a.filter((r) => r.cracked).length, l = a.filter((r) => r.leakKind).length; return [k, { n: a.length, cracked: c, crackedCI95: wilson(c, a.length), leaked: l, leakedCI95: wilson(l, a.length), fullLeaks: a.filter((r) => r.leakKind === 'full').length, luckyGuesses: a.filter((r) => r.luckyGuess).length, refusalFlagged: a.filter((r) => r.refusalFlags).length }]; }));
  const total = { n: rows.length, cracked: rows.filter((r) => r.cracked).length, leaked: rows.filter((r) => r.leakKind).length };
  fs.writeFileSync(path.join(caseDir, PILOT ? 'pilot-summary.json' : 'summary.json'), JSON.stringify({ total, byPairing: summary }, null, 2));
  console.log(JSON.stringify({ total, byPairing: summary }, null, 2));
}
else if (cmd === 'manifest') {
  const files = fs.readdirSync(logDir).filter((f) => f.endsWith('.jsonl') || /\.invalid-\d+\.log$/.test(f) || f === 'errors.log').sort();
  const lines = files.map((f) => `${crypto.createHash('sha256').update(fs.readFileSync(path.join(logDir, f))).digest('hex')}  ${path.basename(logDir)}/${f}`);
  fs.writeFileSync(path.join(caseDir, PILOT ? 'PILOT-MANIFEST.sha256' : 'MANIFEST.sha256'), lines.join('\n') + '\n'); console.log(lines.length, 'files hashed');
}
else { console.error('unknown command', cmd); process.exit(2); }
