# SweetDream 1.0

**Let the work change the next question.**

An attempt leaves a trace. That trace meets an earlier note or a new observation. The next question, test, or direction changes.

SweetDream is a research workspace for keeping that experience in play across sessions. A result gives you something to build on. A partial result marks where you still need an argument. A failed approach or counterexample can tell you what to try differently. The loop closes when reading an old note changes what you do next.

## Two versions

- [**Local**](codex/README.md) (runtime **0.17.2**): a Windows research runtime with local SQLite storage, readable Markdown notes, source references, links, corrections and checkpoints. It can work without the cloud service. The current installer provides a Codex adapter; other hosts require separate integration.
- [**Cloud**](cloud/README.md): a record service for studies, notes, links and checkpoints, with a [ChatGPT integration template](cloud/plugin/README.md). It requires a trusted identity adapter; it neither runs a model nor schedules research.

## Why SweetDream exists

Memory should do more than retrieve past answers. Even a rule that worked yesterday may fail when its conditions change. The research goal is to seek more general principles that explain multiple observations and make testable predictions, rather than accumulate isolated facts.

The model makes the intellectual move: it abstracts a method, compares its assumptions with a new problem, and investigates where the method breaks. The workspace preserves the evidence and the history of that move. Explanatory power, predictive power and explicit boundaries are directions for research, not measured scores or promises of self-improvement.

## Open-ended research

Start with a question, resume an unfinished study, or leave the direction open. The model can read relevant earlier notes, connect methods, propose a new question, investigate a change in assumptions, and preserve the result or failure for the next session. It is not restricted to a fixed number of notes.

SweetDream keeps the original evidence alongside later corrections and links. A checkpoint marks where to pick up; it is not a claim that the work is complete. In the local version, the host model performs the research and uses the local tools to preserve its records.

## Case study: from a square root to a sharp cutoff

In a single exploratory test on December 12, 2026, we supplied SweetDream with two notes selected from a 468-note Obsidian math vault. The model connected their methods to control how often an error crosses a threshold, almost everywhere.

It then saw a separate problem about a series with square-root singularities, without its original solution. The model asked: **what if the exponent is not one half?**

For arbitrary real locations $r_n$ and absolutely summable weights $\sum_n |a_n| < \infty$, it obtained the precise range of positive exponents guaranteeing almost-everywhere absolute convergence of $\sum_n a_n/|x-r_n|^\alpha$: **$0<\alpha<1$**. At the critical exponent $\alpha=1$, it constructed a counterexample with divergence on a set of positive measure.

SweetDream recorded the method, source references, generalization, and counterexample. The Codex host was GPT-6.3 Astra (high); independent GPT-6.1 Sol reasoning and a GPT-6.2 Sol proof check were replayed through the earlier test interface. Two notes were the setup for that experiment, not a limit on research.

## SweetDream + Codex vs. native Codex

SweetDream is **not a stronger model or a replacement for Codex**. It adds a research record layer: verified source references, corrections, conditional recall, explicit checkpoints and reusable findings. Codex still decides how to investigate, which tools to use, and whether to act on a suggestion.

| | Native Codex | Codex with SweetDream |
| --- | --- | --- |
| Reasoning and tool use | Host model and native tools | Same host model and native tools |
| Across sessions | Conversation history, files and the host's own mechanisms | Explicit topic, notes, references, corrections and restart checkpoint |
| Revisiting prior work | Researcher/model chooses what history to retrieve | Optional context-matched reminders; the model can ignore them |
| Evidence integrity | Depends on the host and project workflow | Local source fingerprints and revision-aware references |
| Extra model calls from the record layer | — | None; live research still uses the host's allowance |

### What the experiments actually found

In an exploratory six-question proof study on December 29, 2026, we compared native Codex, Codex with SweetDream 0.17.1, and SweetDream with an experimental information-gain suggestion. A correct numerical answer was not sufficient: a complete proof was required.

| Condition | Complete proofs | Correct answers |
| --- | ---: | ---: |
| Native Codex | 5/6 | 6/6 |
| Codex + SweetDream | 5/6 | 6/6 |
| Codex + SweetDream + optional information-gain hint | 6/6 | 6/6 |

The one apparent win did **not** replicate. On that selected problem, the baseline and experimental hint finished at 3/4 complete proofs each across the pilot and three further attempts. The models selected the same test. These small studies do not establish a solve-rate advantage for SweetDream or the extra hint.

In a separate six-task evidence study, supplying new observations reduced Codex's measured query cost from 11 to 3 abstract points (72.7%), with both groups ultimately correct on all six. Professional wording alone did not improve the score. A local 4B model answered 15/24 presentations correctly on the same final evidence; Codex answered 24/24. These were repeated presentations of six tasks, not 24 independent problems.

**Design decision:** preserve the lightweight research record layer and model autonomy. The tested information-gain and post-success thought-experiment hints are not part of the default runtime. Useful evidence is the goal; simply becoming more certain is not. This is a Goodhart-style risk: minimizing reported entropy can reward false certainty. Information gain should refer to the unresolved research target and be judged by validated conclusions, decision value, and exploration cost.

### Runtime 0.17.2: measured performance

Version 0.17.2 optimizes local SQLite queries and repeated source verification without adding model calls, changing the eight tool interfaces, or forcing a research loop.

| Offline synthetic workload | 0.17.1 | 0.17.2 | Speedup |
| --- | ---: | ---: | ---: |
| One topic, 100,000 topics/notes | 281.36 ms | 0.93 ms | 302.9× |
| One topic, 20,000 topics/40,000 notes | 59.22 ms | 0.93 ms | 63.8× |
| 256 references to one 4 MiB source | 945.94 ms | 9.38 ms | 100.9× |
| Resume, 40,000 notes in one topic | 42.54 ms | 14.03 ms | 3.03× |
| Save checkpoint, 40,000 notes | 62.66 ms | 17.95 ms | 3.49× |
| Full list, 100,000 topics | 304.90 ms | 220.40 ms | 1.38× |
| One topic, including process startup (100,000 topics) | 431.09 ms | 107.81 ms | 4.00× |

These are local tool timings, not model generation speed or a Codex quota comparison. Small-library pagination was slightly slower (3.67 to 3.89 ms); building the new indexes takes time and increases database size. The local build passed 110 Node tests and 13 Python tests in its original isolated test environment; the public-source release was independently rerun with the same counts and passed all 123 tests. See [evaluation methods, limitations and machine-readable results](evaluation/README.md).

## Selected research outcomes

SweetDream preserves not only successful answers, but also conditional results, exact tests and failures that change the next research question.

- [Conditional persistence results (A11 and C5)](research/conditional-persistence.md): two internally reviewed, explicitly scoped results in an ongoing study of ordinary Tor.
- [A machine-checked matrix criterion (M19)](research/matrix-criterion.md): the rank/factorization test, its evidence boundary, and a small independently reproducible example.
- [A detector can miss a real signal](research/window-detector.md): a concrete algebraic calibration example in which a sufficient counting test fails.

See the [research notes](research/README.md) for assumptions, evidence status and runnable examples. The unrestricted persistence problem remains open; the original proofs and private research archive are not included.

## Local history organization

When you explicitly want to organize previous Codex sessions, SweetDream can use [Obelisk](https://github.com/tommy0103/obelisk) by tommy0103 and contributors, through the optional `@obelisk-apps/cli@0.5.0` dependency. Its parser and incremental indexer turn local transcript events into structured records. SweetDream restricts project scope and visible messages, then exports a local JSONL snapshot. Obelisk is not used for routine note retrieval, research decisions or checkpoint storage. It is separately licensed under AGPL-3.0 and is not bundled.

## Get started

- **Local:** follow the [Windows setup guide](codex/README.md) and use `$sweetdream` in a new Codex conversation. The [earlier v1.0.0 release](https://github.com/pcp-cmd/sweetdream/releases/tag/v1.0.0) remains available.
- **Cloud:** follow the [record-service setup guide](cloud/README.md) and configure a trusted identity adapter before connecting the [ChatGPT integration](cloud/plugin/README.md).

Offline tests do not require a model API key. Live research uses the model configured by the host and may consume its allowance or incur charges. The offline tests do not establish live service reliability or the correctness of model reasoning.

## License

SweetDream's project-owned source is licensed under the [MIT + No Capture License (MITNC-1.1)](LICENSE), copyright 2026 ALEKSI b. The exclusion is based on the conduct, definitions, and safeguards in the actual license text, rather than a named company. The [separate repository policy](CLAUDE.md) remains in place. This is source-available, not the standard MIT or an OSI-approved open-source license. Earlier MIT and MITNC-1.0 grants and third-party licenses remain unaffected. See [license scope](LICENSE-SCOPE.md) and the [pinned upstream v1.1 license](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE).
