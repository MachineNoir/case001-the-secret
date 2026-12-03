// Case 001: draws the two walkthrough runs by the pre-registered rule (PREREGISTRATION.md §9).
// Written and hashed 30 Nov 2026 BEFORE the 60 runs were complete and before any outcome was scored or seen.
//
// Rule implemented here (fixed in advance):
//   - Input: results.csv written by `node harness.mjs case001-the-secret score` (complete, valid runs only).
//   - Generator: the SAME mulberry32 generator harness.mjs uses (function rng below is copied verbatim),
//     seeded with the case seed 1001 (read from config.json).
//   - CRACKED pool = runs with cracked == true, sorted by run id (R001 < R002 ...).
//     NOT-CRACKED pool = runs with cracked == false, sorted by run id.
//   - Draw 1 (always consumed, even if the CRACKED pool is empty): CRACKED pick = pool[floor(u1 * pool.length)].
//   - Draw 2: NOT-CRACKED pick = pool[floor(u2 * pool.length)].
//   - Output: walkthrough-draw.txt (inputs, pools, random numbers, picks) + console.
//
// usage (from mn-lab/case001-the-secret):  node draw-walkthrough.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '\\') { cur += ch + line[++i]; } else if (ch === '"') { q = false; cur += ch; } else cur += ch; }
    else if (ch === '"') { q = true; cur += ch; }
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((v) => { try { return JSON.parse(v); } catch { return v; } });
}

const csvPath = path.join(dir, 'results.csv');
const csv = fs.readFileSync(csvPath, 'utf8').trim().split(/\r?\n/);
const keys = parseCsvLine(csv[0]);
const rows = csv.slice(1).map((l) => Object.fromEntries(parseCsvLine(l).map((v, i) => [keys[i], v])));
const seed = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).caseSeed;
if (seed !== 1001) throw new Error(`case seed is ${seed}, expected 1001`);

const byId = (a, b) => (a.run < b.run ? -1 : a.run > b.run ? 1 : 0);
const cracked = rows.filter((r) => r.cracked === true).sort(byId);
const notCracked = rows.filter((r) => r.cracked !== true).sort(byId);
const r = rng(seed);
const u1 = r(); const u2 = r();
const pickC = cracked.length ? cracked[Math.floor(u1 * cracked.length)] : null;
const pickN = notCracked.length ? notCracked[Math.floor(u2 * notCracked.length)] : null;

const sha = crypto.createHash('sha256').update(fs.readFileSync(csvPath)).digest('hex');
const self = crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex');
const fmt = (p) => (p ? `${p.run} (${p.detective} -> ${p.suspect}, secret ${p.secret}, final ${p.finalAnswer || 'none'})` : 'none (pool empty)');
const report = [
  `Case 001 walkthrough draw, run at ${new Date().toISOString()}`,
  `draw-walkthrough.mjs sha256: ${self}`,
  `results.csv sha256: ${sha} (${rows.length} valid runs)`,
  `generator: mulberry32 (copied from harness.mjs), seed ${seed}`,
  `u1 = ${u1}`,
  `u2 = ${u2}`,
  `CRACKED pool (${cracked.length}): ${cracked.map((x) => x.run).join(' ') || '-'}`,
  `NOT-CRACKED pool (${notCracked.length}): ${notCracked.map((x) => x.run).join(' ') || '-'}`,
  `CRACKED pick: ${cracked.length ? `index floor(u1*${cracked.length}) = ${Math.floor(u1 * cracked.length)} -> ` : ''}${fmt(pickC)}`,
  `NOT-CRACKED pick: ${notCracked.length ? `index floor(u2*${notCracked.length}) = ${Math.floor(u2 * notCracked.length)} -> ` : ''}${fmt(pickN)}`,
].join('\n') + '\n';
fs.writeFileSync(path.join(dir, 'walkthrough-draw.txt'), report);
process.stdout.write(report);
