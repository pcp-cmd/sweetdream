# SweetDream 1.0

**Let the work change the next question.**

An attempt leaves a trace. That trace meets an earlier note or a new observation. The next question, test, or direction changes.

SweetDream is a research workspace for keeping that experience in play across sessions. A result gives you something to build on. A partial result marks where you still need an argument. A failed approach or counterexample can tell you what to try differently. The loop closes when reading an old note changes what you do next.

## Two versions

- [**Local**](codex/README.md): a Windows research runtime with local SQLite storage, readable Markdown notes, source references, links, corrections and checkpoints. It can work without the cloud service. The current installer provides a Codex adapter; other hosts require separate integration.
- [**Cloud**](cloud/README.md): a record service for studies, notes, links and checkpoints, with a [ChatGPT integration template](cloud/plugin/README.md). It requires a trusted identity adapter; it neither runs a model nor schedules research.

## Why SweetDream exists

Memory should do more than retrieve past answers. Even a rule that worked yesterday may fail when its conditions change. The research goal is to seek more general principles that explain multiple observations and make testable predictions, rather than accumulate isolated facts.

The model makes the intellectual move: it abstracts a method, compares its assumptions with a new problem, and investigates where the method breaks. The workspace preserves the evidence and the history of that move. Explanatory power, predictive power and explicit boundaries are directions for research, not measured scores or promises of self-improvement.

## Open-ended research

Start with a question, resume an unfinished study, or leave the direction open. The model can read relevant earlier notes, connect methods, propose a new question, investigate a change in assumptions, and preserve the result or failure for the next session. It is not restricted to a fixed number of notes.

SweetDream keeps the original evidence alongside later corrections and links. A checkpoint marks where to pick up; it is not a claim that the work is complete. In the local version, the host model performs the research and uses the local tools to preserve its records.

## Case study: from a square root to a sharp cutoff

In a single December 12, 2026 exploratory test, an earlier SweetDream prototype selected two notes from a 468-note Obsidian math vault. One analyzed how often an error crosses a threshold; the other bounded the sum of the errors. The research model connected them: a summable cost can control how often a fixed threshold is crossed, almost everywhere.

Only then did the model see a third note's problem, without its solution. It asked whether a series with square-root singularities converges absolutely for almost every real number. The model asked a broader question: **what if the exponent is not one half?**

For arbitrary real locations $r_n$ and weights with $\sum_n |a_n| < \infty$, the resulting argument gave the exact range of positive exponents for which $\sum_n a_n/|x-r_n|^\alpha$ is guaranteed to converge absolutely almost everywhere: **$0<\alpha<1$**. At $\alpha=1$, it constructed locations and weights for which the series diverges on a set of positive measure.

The recorded Codex host was GPT-6.3 Astra (high). Separate GPT-6.1 Sol reasoning calls proposed and tested the method and explored its variation; GPT-6.2 Sol participated in a proof check. The test selected and verified actual notes, with model responses generated in separate contexts and replayed through the earlier interface. The exponent generalization was not a preselected target. It is a worked generalization of an exercise, not a claim of a new mathematical theorem or an uninterrupted autonomous run. The two-source setup was a controlled experiment, not a research limit. [Historical experiment implementation](https://github.com/pcp-cmd/sweetdream/blob/e82ca14086252f966c6cdc18a6face914c8a0dee/pi/explore.ts#L120-L174).

## Local history organization

When you explicitly want to organize previous Codex sessions, SweetDream can use [Obelisk](https://github.com/tommy0103/obelisk) by tommy0103 and contributors, through the optional `@obelisk-apps/cli@0.5.0` dependency. Its parser and incremental indexer turn local transcript events into structured records. SweetDream restricts project scope and visible messages, then exports a local JSONL snapshot. Obelisk is not used for routine note retrieval, research decisions or checkpoint storage. It is separately licensed under AGPL-3.0 and is not bundled.

## Get started

- **Local:** follow the [Windows setup guide](codex/README.md) and use `$sweetdream` in a new Codex conversation. The [earlier v1.0.0 release](https://github.com/pcp-cmd/sweetdream/releases/tag/v1.0.0) remains available.
- **Cloud:** follow the [record-service setup guide](cloud/README.md) and configure a trusted identity adapter before connecting the [ChatGPT integration](cloud/plugin/README.md).

Offline tests do not require a model API key. Live research uses the model configured by the host and may consume its allowance or incur charges. The offline tests do not establish live service reliability or the correctness of model reasoning.

## License

SweetDream's project-owned source is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE), copyright 2026 ALEKSI b. The license excludes Anthropic and its covered affiliates, systems and uses as defined in its text; independent third-party use is subject to the actual license terms. This is source-available, not the standard MIT or an OSI-approved open-source license. Earlier MIT grants and third-party licenses remain unaffected. See [license scope](LICENSE-SCOPE.md) and the [upstream license project](https://github.com/the-shop/mitnc).
