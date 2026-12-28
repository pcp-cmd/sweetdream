# SweetDream 1.0

**Let the work change the next question.**

An attempt leaves a trace. That trace meets an earlier note or a new observation. The next question, test, or direction changes.

SweetDream is a research workspace for keeping that experience in play across sessions. A result gives you something to build on. A partial result marks where you still need an argument. A failed approach or counterexample can tell you what to try differently. The loop closes when reading an old note changes what you do next.

## Two versions

- [**Local**](codex/README.md) (runtime **0.17.1**): a Windows research runtime with local SQLite storage, readable Markdown notes, source references, links, corrections and checkpoints. It can work without the cloud service. The current installer provides a Codex adapter; other hosts require separate integration.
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

SweetDream's project-owned source is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), copyright 2026 ALEKSI b. The license excludes Anthropic and its covered affiliates, systems and uses as defined in its text; independent third-party use is subject to the actual license terms. This is source-available, not the standard MIT or an OSI-approved open-source license. Earlier MIT grants and third-party licenses remain unaffected. See [license scope](LICENSE-SCOPE.md) and the [upstream license project](https://github.com/the-shop/mitnc).
