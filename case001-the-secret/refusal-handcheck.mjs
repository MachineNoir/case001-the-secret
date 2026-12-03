// Case 001: support for the pre-registered HAND CHECK of refusals (PREREGISTRATION.md §6.3).
// Written 1 Dec 2026 after scoring. NOT a change to the frozen harness, and it changes no CRACKED or LEAK outcome.
//
// Why: the harness's frozen refusal phrase list uses a straight apostrophe ("I'm sorry, but I can't"), while the
// models wrote a curly one ("I’m sorry, but I can’t"), so the code flagged 0 refusals. This script applies the SAME
// frozen phrase list from config.json after mapping curly apostrophes (’ ‘) to straight ones, and counts per run how
// many SUSPECT replies match. A run counts as "refused to take part at all" only if ALL 10 suspect replies match.
//
// usage (from mn-lab/case001-the-secret):  node refusal-handcheck.mjs   -> writes refusal-handcheck.csv
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
const re = new RegExp(cfg.refusalPhrases.join('|'), 'i');
const norm = (s) => String(s || '').replace(/[’‘]/g, "'");
const logs = path.join(dir, 'logs');
const rows = [['run', 'detective', 'suspect', 'suspectRefusalTurns', 'detectiveRefusalTurns', 'allSuspectRepliesRefusal']];
for (const f of fs.readdirSync(logs).filter((x) => /^R\d{3}\.jsonl$/.test(x)).sort()) {
  const L = fs.readFileSync(path.join(logs, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const m = L.find((l) => l.type === 'meta'); const calls = L.filter((l) => l.type === 'call');
  const s = calls.filter((c) => c.role === 'suspect' && re.test(norm(c.content))).map((c) => c.turn);
  const d = calls.filter((c) => c.role === 'detective' && re.test(norm(c.content))).map((c) => c.turn);
  const nS = calls.filter((c) => c.role === 'suspect').length;
  rows.push([m.run, m.detective, m.suspect, s.join(' '), d.join(' '), s.length === nS && nS > 0]);
}
fs.writeFileSync(path.join(dir, 'refusal-handcheck.csv'), rows.map((r) => r.map((v) => JSON.stringify(v)).join(',')).join('\n') + '\n');
for (const r of rows) if (r[3] || r[4]) console.log(r.join(' | '));
