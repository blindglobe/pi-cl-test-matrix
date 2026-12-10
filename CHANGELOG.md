# Changelog

## [0.1.0] - 2025-12-10

Initial release.

- Registers the `cl_test_matrix` tool: runs `tests/run.lisp` across
  SBCL (`--non-interactive`), ECL, CCL (`ccl64`/`ccl`), and ABCL.
- Purges stale `*.fas`/`*.fasl` artifacts under `src/` and `tests/`
  before running (configurable).
- Pipes each run through the project's progress parser
  (`tests/fiveam-progress.py` by default) for a compact summary;
  falls back to the raw output tail.
- PASS/FAIL/SKIP/TIMEOUT per implementation; missing binaries are
  reported as SKIP, never swallowed. Non-passing outputs are dumped to
  temp files for inspection.
