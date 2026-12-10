/**
 * cl-test-matrix — multi-implementation Common Lisp test runner for pi.
 *
 * Registers a `cl_test_matrix` tool that runs a project's test entry
 * point (default: tests/run.lisp, the convention where the runner
 * self-loads Quicklisp and sets the process exit status) across every
 * installed implementation — SBCL, ECL, CCL, ABCL — optionally purging
 * stale compiled artifacts (*.fas / *.fasl) first, and pipes each run's
 * combined output through the project's progress parser (e.g.
 * tests/fiveam-progress.py) for a compact per-implementation summary.
 *
 * Rationale: a CL codebase that must build across implementations needs
 * the full matrix run after every change; a single green implementation
 * hides the rest. One tool call replaces the four --load invocations and
 * the parser piping, and reports honestly (skipped/timeout are first-class
 * outcomes, never swallowed).
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

import {
	DEFAULT_IMPLS,
	runMatrix,
	formatMatrixReport,
	dumpOutput,
} from "./runner.ts";

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "cl_test_matrix",
		label: "CL Test Matrix",
		description:
			"Run a Common Lisp project's test suite across all installed " +
			"implementations (SBCL, ECL, CCL, ABCL). Optionally purges stale " +
			"compiled artifacts first and pipes each run through the project's " +
			"progress parser. Returns a per-implementation PASS/FAIL/SKIP " +
			"report with summaries.",
		promptSnippet: "Run the CL test suite across all implementations",
		promptGuidelines: [
			"Use cl_test_matrix after changing CL source in a multi-implementation project; a single green implementation can hide failures on the others.",
		],
		parameters: Type.Object({
			project: Type.Optional(
				Type.String({
					description:
						"Path to the project root containing the runner (default: current working directory)",
				}),
			),
			runner: Type.Optional(
				Type.String({
					description:
						"Runner script path relative to the project (default: tests/run.lisp)",
				}),
			),
			parser: Type.Optional(
				Type.String({
					description:
						"Progress parser path relative to the project, e.g. tests/fiveam-progress.py " +
						"(default: that path if it exists; otherwise the raw output tail is reported)",
				}),
			),
			impls: Type.Optional(
				Type.Array(Type.String(), {
					description:
						"Implementation names to run (default: all known — sbcl, ecl, ccl, abcl)",
				}),
			),
			clean: Type.Optional(
				Type.Boolean({
					description:
						"Purge stale compiled artifacts (*.fas/*.fasl) under src/ and tests/ before running (default: true)",
				}),
			),
			timeoutMs: Type.Optional(
				Type.Number({
					description: "Per-implementation timeout in milliseconds (default: 300000)",
				}),
			),
		}),
		async execute(_toolCallId, params) {
			const project = params.project ?? process.cwd();
			const runner = params.runner ?? "tests/run.lisp";
			const runnerPath = join(project, runner);
			if (!existsSync(runnerPath)) {
				return {
					content: [
						{
							type: "text",
							text: `cl_test_matrix: runner not found at ${runnerPath}`,
						},
					],
					details: { error: true },
				};
			}

			// Default parser: the project's fiveam-progress.py, if present.
			const parser =
				params.parser ??
				(existsSync(join(project, "tests", "fiveam-progress.py"))
					? "tests/fiveam-progress.py"
					: undefined);

			const impls = DEFAULT_IMPLS.map((s) => s.name);
			const unknown = (params.impls ?? []).filter((n) => !impls.includes(n));
			const matrix = runMatrix(project, runner, {
				impls: params.impls,
				clean: params.clean ?? true,
				parser,
				timeoutMs: params.timeoutMs,
			});

			let report = formatMatrixReport(project, runner, matrix);
			if (unknown.length > 0) {
				report += `\n  note: unknown implementation name(s) ignored: ${unknown.join(", ")}`;
			}
			// Dump full outputs of non-passing runs for later inspection.
			const dumps = matrix.results
				.filter((r) => r.status !== "passed" && r.status !== "skipped")
				.map((r) => `${r.name}: ${dumpOutput(project, r.name, r.output)}`);
			if (dumps.length > 0) {
				report += `\n  full outputs: ${dumps.join("; ")}`;
			}

			const allGreen =
				matrix.results.every((r) => r.status === "passed" || r.status === "skipped") &&
				matrix.results.some((r) => r.status === "passed");

			return {
				content: [{ type: "text", text: report }],
				details: {
					green: allGreen,
					results: matrix.results.map((r) => ({
						impl: r.name,
						status: r.status,
						exitCode: r.exitCode,
					})),
				},
			};
		},
	});
}
