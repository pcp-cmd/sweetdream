# SweetDream 1.0

SweetDream is a research companion for Codex. It stores research notes, source references, links between notes, and checkpoints. The model does the research. SweetDream does not schedule background runs or add an automatic continuation hook.

## Install on Windows

Use Python 3.11 or later and Node.js 22.19 or later. Extract the release, then run `install.cmd`. It registers SweetDream for the current user. Open a new Codex conversation and enter `$sweetdream`.

## Local knowledge and optional sync

To use your own source folders, configure `SWEETDREAM_MATH_DIR` and `SWEETDREAM_GAP_DIR`. The public package does not include any personal research library, notes, credentials, or connection configuration. Optional sync requires explicit account and library configuration. Verify original sources before using summaries as evidence.

See the [Windows user guide](README.zh-CN.md) and [runtime guide](SweetDream-Codex/README.md).

## Testing

From the source root run `node --experimental-strip-types --test SweetDream-Codex/tests/*.mjs` and `python -m unittest discover -s SweetDream-Codex/tests -p '*_test.py'`. Tests use local fixtures. Third-party dependencies retain their own licensing.
