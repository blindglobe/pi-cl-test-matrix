# pi-cl-test-matrix

Multi-implementation Common Lisp test runner for
[pi](https://github.com/badlogic/pi-mono).

## What it does

Registers a **`cl_test_matrix`** tool that runs a project's test entry
point across every installed implementation and reports honestly:

- Runs `tests/run.lisp` (the convention: self-loads Quicklisp, sets the
  process exit status) under **SBCL** (`--non-interactive`), **ECL**,
  **CCL** (`ccl64`/`ccl`), and **ABCL**.
- **Purges stale compiled artifacts** (`*.fas` / `*.fasl` under `src/`
  and `tests/`) before running, so source changes are never masked by
  stale builds (disable with `"clean": false`).
- Pipes each run's combined output through the project's progress
  parser (`tests/fiveam-progress.py` by default, if present) for a
  compact summary; falls back to the raw output tail otherwise.
- Reports **PASS / FAIL / SKIP / TIMEOUT** per implementation — a
  missing binary is a first-class `SKIP`, never swallowed.
- Dumps full outputs of non-passing runs to temp files for inspection.

Parameters (all optional): `project` (default cwd), `runner` (default
`tests/run.lisp`), `parser`, `impls` (subset by name), `clean`
(default true), `timeoutMs` (default 300000).

A codebase that must build across implementations needs the full matrix
after every change; a single green implementation hides the rest. One
tool call replaces the per-implementation invocations and the parser
piping.

## Install

```bash
pi install git:github.com/blindglobe/pi-cl-test-matrix@v0.1.0
```

Or try it for one invocation without adding it to settings:

```bash
pi -e git:github.com/blindglobe/pi-cl-test-matrix
```

Or from a local checkout while developing:

```bash
pi install ./pi-cl-test-matrix
```

## Security note

Extensions run with your full system permissions and can execute
arbitrary code. Review the source before installing.

## Layout

```text
pi-cl-test-matrix/
├── package.json
├── README.md
├── CHANGELOG.md
└── extensions/
    └── cl-test-matrix/
        ├── index.ts      # entry point (cl_test_matrix tool)
        └── runner.ts     # binary resolution, artifact purge, run + parse
```

Companion packages: [pi-cl-parens](https://github.com/blindglobe/pi-cl-parens) (paren balance),
[pi-cl-package-lint](https://github.com/blindglobe/pi-cl-package-lint) (portability rules),
[pi-cl-reload](https://github.com/blindglobe/pi-cl-reload) (one-shot compile check),
[pi-cl-repl](https://github.com/blindglobe/pi-cl-repl) (persistent session) — together they catch
structural, stylistic, and behavioral regressions.

## License

MIT
