# SweetDream for Pi 3.2.1

SweetDream can review a software project, pursue a mathematical question, or try transferring a method between notes in Pi. It reads the material you authorize, keeps checkpoints, and does not execute commands found in notes. Exact citation checks and a model's review are not mathematical proof.

This source candidate uses the existing 3.2.1 baseline; it is not an upgrade release. The separate cloud record service and ChatGPT plugin do not run the Pi model loop.

The source is publicly viewable. No first-party license has been selected; public visibility does not grant additional permissions to use, modify, or redistribute it. Third-party materials follow their included terms. This candidate is not published to npm and does not claim production acceptance.

## Install

1. Install a compatible Pi host. This candidate targets the `@earendil-works/pi-coding-agent` 1.10.x interface on Node.js 22.19 or later. The offline suite uses Node.js 24 and does not need a Pi installation or a model.
2. Keep the source in a stable directory. Run `node install.mjs --check`. If another registration exists, run `pi list` to check its origin. Use `pi remove <old-origin>` to remove the registration only. Keep the prior files and saved state. Do not register the same extension at both project and global scope.
3. Run `pi install <absolute-path-to-this-directory>` and restart Pi. Managed Pi installations can also use `node install.mjs --install`. There are no separate extension runtime dependencies. Use an isolated settings directory to try an unfamiliar host.
4. Before starting Pi, set `SWEETDREAM_MATH_DIR` to an absolute path if you want to use a math collection. No collection is selected by default. You can point it at the synthetic [examples](examples/) first.

## Try it

**Offline:** Run `npm test`. The suite simulates Pi and model replies. It checks that declining access sends nothing, citations are resolved without replacing the draft, a checkpoint resumes at the right step, and changing a source precludes silently resuming. It needs no network, API key, or model credits.

**Interactive:** With a model configured, try `/dream Where does a proof that an injection between finite sets of equal size is surjective use finiteness?` Review the source scope and possible costs before confirming. Use `/dream progress` to check the record and `/dream cancel` to stop. Repeated live runs need not produce the same answer.

| Command | Purpose |
| --- | --- |
| `/dream` or `/dream ask <question>` | Start a focused study in the editor or from the command line. |
| `/dream progress` | Check this project's status and checkpoint without a model request. |
| `/dream resume [record-id]` | Resume the latest or a selected record. Confirm again after source, model, and endpoint checks. |
| `/dream cancel` | Cancel any scheduled review and stop further requests for this task. A sent request cannot be withdrawn. If canceled while the initial confirmation is open, a late acceptance is ignored and a new question can start. |
| `/dream explore` / `/dream preview` | Sample a method, a related note, and a held-out question. An exploration issues at most two model requests; preview reads locally only. |
| `/dream allow` / `/dream deny` | Grant or revoke exploration access. Denying also revokes chat lookup access and cancels active math work. |
| `/dream tools off` | Turn off lookup for this conversation. It does not stop an active focused study. |
| `/dream on` / `/dream off` | Turn project observation and review on or off without changing focused study. Automatic project review is a separate opt-in. |
| `/dream run` / `/dream next` | Review project evidence now or schedule one review. May use the current model. |

## Sources, requests, and checkpoints

- Before a focused study, Pi shows the model, thinking level, and collection scope. SweetDream sends the question, selected excerpts, up to 80 method titles, and necessary prior context to the configured Pi model. Document filters cannot guarantee the removal of all sensitive material. A remote model may incur charges.
- Focused studies have **no fixed round limit, total request cap, per-request timeout, or overall time limit**. Output tokens remain subject to the model and its host. The response safety check of 30,000 characters is not a spending cap. Quota exhaustion, authentication failure, source changes, unclassified provider errors, or cancellation can pause a study.
- A study locates the obstacle, then separates the attempt from review. Two rounds without progress lead to a different route. A candidate triggers another review, not automatic acceptance or stopping. Only explicit short-term throttling or overload triggers at most five retries. On truncation, the same step gets one narrower attempt. Retries may incur charges.
- The attempt selects passage IDs. SweetDream fills exact quotations from the frozen excerpts. If selection fails, it repairs citations once without rewriting the argument. A draft that still fails the citation check is saved as unverified. If review has not finished, resume continues review instead of regenerating the attempt.
- Questions, citations, and reports are stored in plain text under Pi's data directory, separated by working directory. Focused study rechecks current materials and sources cited in the last five rounds. It also verifies passage fingerprints when restoring a draft. A new record becomes visible only after it is saved. A broken record will not silently open a different study; use the intended record ID. Existing report names are supported; new focused-study reports use `Research.md`, and new exploration reports use `Method.md`. A migration that changes the set of source files does not automatically rerun an old draft.
- Optional archive lookup: set `SWEETDREAM_ARCHIVE_DIR` to an absolute path. Add `[archive]` to the question or configure `SWEETDREAM_ARCHIVE_KEYWORDS` as comma- or newline-separated trigger terms. The math collection reads top-level Markdown only; the archive scans subdirectories with filters. Only select material you intend to send to the current model. The preexisting archive marker still works. Older configured path and tool aliases (`SWEETDREAM_GAP_DIR` and `gap`) remain accepted. There is no built-in topic folder, keyword list, or personal ranking.
- Resume with the original working directory, model, and configured source scope. Keep Pi's data directory, original notes, and installation so you can switch back by changing registrations. Do not move persisted state directly across models or working directories.

The exploration mode uses distinct signs of overlap with both the held-out question and the method to prioritize a later retest. A repeated keyword or an identical pair alone is not enough. This is a conservative selection check, not a test of mathematical correctness.

## Source layout

Focused study: `sweetdream.ts` calls `research.ts`, `sources.ts`, `evidence.ts`, and `model.ts`. Exploration: `explore.ts` and `sampler.ts`. Chat lookup: `native.ts`; first use needs scope approval and does not generate its own model request. Project observation and review use a separate local SQLite database, which is not shipped as source.

Run `npm test` for the offline suite. For an additional host test with a local Pi 1.10.0 CLI and mock provider, run `node tests/evidence-rpc.mjs ./sweetdream.ts <Pi-CLI.js>`. That harness uses separate Pi settings and a loopback fixture, not a live provider. Other host harnesses are under `tests/`. `npm run inspect` checks the package manifest without publishing it.
