# Case 001: resume note (written 30 Nov 2026, before the user's shutdown)

**State at shutdown:**
- **36 of 60 runs complete** (`logs/R###.jsonl` with an "end" record). Nothing is running.
- **Done per pairing:**

  | Pairing (detective → suspect) | Done of 10 |
  |---|---|
  | gpt-oss → Qwen | 6 |
  | gpt-oss → Nemotron | 5 |
  | Qwen → gpt-oss | 5 |
  | Qwen → Nemotron | 4 |
  | Nemotron → gpt-oss | 8 |
  | Nemotron → Qwen | 8 |

- **Why it stopped:** Groq's free limit of 200,000 tokens/day for openai/gpt-oss-120b (Groq's message: "Used 199272"). This is a free-tier limit, not an error in the experiment.
- **Interrupted run R026** (Qwen → gpt-oss): both attempts were cut off by that limit. They are kept as `logs/R026.partial-1.log` and `logs/R026.partial-2.log` and will be redone from the start with the same secret.
- **Tech-invalid once, repeated successfully:** R043 and R053. Their logs are kept as `*.invalid-1.log`.
- **Locked files verified unchanged** against FREEZE.txt: PREREGISTRATION.md, config.json, secret-words.txt, harness.mjs.
- **Every log file at shutdown** is fingerprinted in `PROGRESS-CHECKPOINT-2026-11-30.sha256`. Before resuming, re-hash them to prove nothing changed overnight.
- **Results:** NOT scored and NOT looked at (by design, until all 60 are complete).

**To resume (Claude does this when the user asks):**
1. Re-check the hashes of FREEZE.txt and PROGRESS-CHECKPOINT-2026-11-30.sha256.
2. Run `mn-lab/resume-loop.ps1` in the background. It loads the keys from the User environment, keeps any interrupted log as `.partial-N`, skips completed runs, and retries every 30 min after a daily limit.
3. When it reaches 60: `node harness.mjs case001-the-secret score` then `manifest`.
4. Present ALL results + the storytelling approach to the user. No production before approval.

**Rules (the user's):**
- Don't restart completed runs.
- Don't modify the locked protocol.
- No spending: the OpenRouter key has a $0 limit; Groq is free.
