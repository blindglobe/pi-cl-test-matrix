/**
 * Multi-implementation Common Lisp test-matrix runner.
 *
 * Runs a project's FiveAM (or plain) test entry point across every
 * installed Lisp implementation, optionally purging stale compiled
 * artifacts first, and pipes each run's combined output through the
 * project's progress parser (e.g. tests/fiveam-progress.py) to produce
 * a compact per-implementation summary.
 *
 * This module is pure orchestration — no pi imports — so it can be
 * unit-tested under Node directly.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

/** One implementation in the matrix. */
export interface ImplSpec {
	/** Display name. */
	name: string;
	/** Binary names to try, in order (first found wins). */
	candidates: string[];
	/** Argument vector for the runner script. */
	args: (runner: string) => string[];
}

/** The implementations this runner knows about, in report order. */
export const DEFAULT_IMPLS: ImplSpec[] = [
	{
		name: "sbcl",
		candidates: ["sbcl"],
		// SBCL needs --non-interactive so it does not hang on the REPL.
		args: (runner) => ["--non-interactive", "--load", runner],
	},
	{
		name: "ecl",
		candidates: ["ecl"],
		args: (runner) => ["--load", runner],
	},
	{
		name: "ccl",
		candidates: ["ccl64", "ccl"],
		args: (runner) => ["--load", runner],
	},
	{
		name: "abcl",
		candidates: ["abcl"],
		args: (runner) => ["--load", runner],
	},
];

/** Directories checked (after PATH) for implementation binaries. */
export const EXTRA_BIN_DIRS = ["/opt/local/bin", "/usr/local/bin", "/usr/bin", "/bin"];

/** Compiled-artifact patterns purged before a run (stale .fas/.fasl can
 *  mask source changes). */
export const ARTIFACT_EXTS = [".fas", ".fasl"];

/** One implementation's outcome. */
export interface ImplResult {
	name: string;
	/** Resolved binary path, or null when skipped. */
	binary: string | null;
	/** Process exit code, or null when the run was skipped. */
	exitCode: number | null;
	status: "passed" | "failed" | "skipped" | "timeout" | "error";
	/** Parsed summary (from the progress parser) or raw output tail. */
	summary: string;
	/** Full combined output (for diagnostics). */
	output: string;
	/** Files removed by the artifact purge, if any. */
	cleaned: string[];
}

/** Locate an implementation binary: PATH first, then well-known dirs. */
export function resolveBinary(spec: ImplSpec): string | null {
	// PATH lookup via the shell's resolver.
	for (const cand of spec.candidates) {
		const found = spawnSync("/bin/sh", ["-c", `command -v ${cand}`], {
			encoding: "utf8",
		});
		const path = (found.stdout ?? "").trim();
		if (found.status === 0 && path !== "") return path;
	}
	// Well-known install dirs (MacPorts et al.), in case PATH is minimal.
	for (const dir of EXTRA_BIN_DIRS) {
		for (const cand of spec.candidates) {
			const full = join(dir, cand);
			try {
				if (existsSync(full) && statSync(full).isFile()) return full;
			} catch {
				// unreadable dir; skip
			}
		}
	}
	return null;
}

/** Remove stale compiled artifacts (*.fas / *.fasl) under the given
 *  subdirectories of the project. Returns the removed paths. */
export function cleanArtifacts(project: string, subdirs: string[]): string[] {
	const removed: string[] = [];
	for (const sub of subdirs) {
		const dir = join(project, sub);
		let entries;
		try {
			entries = readdirSync(dir);
		} catch {
			continue; // no such dir; nothing to clean
		}
		for (const entry of entries) {
			if (!ARTIFACT_EXTS.some((ext) => entry.endsWith(ext))) continue;
			const full = join(dir, entry);
			try {
				unlinkSync(full);
				removed.push(full);
			} catch {
				// permission or race; skip
			}
		}
	}
	return removed;
}

/** Run one implementation against the runner script. */
export function runImpl(
	project: string,
	spec: ImplSpec,
	binary: string,
	runner: string,
	timeoutMs: number,
): { output: string; exitCode: number | null; timedOut: boolean } {
	const res = spawnSync(binary, spec.args(runner), {
		cwd: project,
		encoding: "utf8",
		timeout: timeoutMs,
		maxBuffer: 64 * 1024 * 1024,
	});
	const stdout = typeof res.stdout === "string" ? res.stdout : "";
	const stderr = typeof res.stderr === "string" ? res.stderr : "";
	const output = stdout + (stderr.length > 0 ? (stdout.endsWith("\n") || stdout === "" ? "" : "\n") + stderr : "");
	const timedOut = res.signal !== null || (res.error != null && /ETIMEDOUT|timeout/i.test(String(res.error.message)));
	return { output, exitCode: typeof res.status === "number" ? res.status : null, timedOut };
}

/** Pipe combined output through the project's progress parser (e.g.
 *  fiveam-progress.py) via stdin. Returns null when the parser or
 *  python3 is unavailable. */
export function runParser(
	project: string,
	parserPath: string,
	output: string,
): string | null {
	const full = join(project, parserPath);
	if (!existsSync(full)) return null;
	const py = spawnSync("/bin/sh", ["-c", "command -v python3"], { encoding: "utf8" });
	if (py.status !== 0) return null;
	const res = spawnSync("python3", [full], {
		cwd: project,
		input: output,
		encoding: "utf8",
		timeout: 60_000,
		maxBuffer: 16 * 1024 * 1024,
	});
	const text = (typeof res.stdout === "string" ? res.stdout : "") +
		(typeof res.stderr === "string" ? res.stderr : "");
	if (res.status !== 0 && text.trim() === "") return null;
	return text.trim();
}

/** Last n non-empty lines of output, for the no-parser fallback. */
export function outputTail(output: string, n = 15): string {
	const lines = output.split("\n").filter((l) => l.trim() !== "");
	return lines.slice(-n).join("\n");
}

/**
 * Run the whole matrix. `opts.impls` selects a subset by name (unknown
 * names are ignored); `opts.clean` purges artifacts first; `opts.parser`
 * is the progress parser path relative to the project (optional).
 */
export function runMatrix(
	project: string,
	runner: string,
	opts: {
		impls?: string[];
		clean?: boolean;
		parser?: string;
		timeoutMs?: number;
	},
): { results: ImplResult[]; cleaned: string[]; runnerPath: string } {
	const timeoutMs = opts.timeoutMs ?? 300_000;
	const specs = DEFAULT_IMPLS.filter(
		(s) => opts.impls === undefined || opts.impls.length === 0 || opts.impls.includes(s.name),
	);
	const cleaned = opts.clean ? cleanArtifacts(project, ["src", "tests"]) : [];

	const results: ImplResult[] = [];
	for (const spec of specs) {
		const binary = resolveBinary(spec);
		if (binary === null) {
			results.push({
				name: spec.name,
				binary: null,
				exitCode: null,
				status: "skipped",
				summary: "binary not found",
				output: "",
				cleaned: [],
			});
			continue;
		}
		const { output, exitCode, timedOut } = runImpl(project, spec, binary, runner, timeoutMs);
		const parsed = opts.parser !== undefined ? runParser(project, opts.parser, output) : null;
		const summary = parsed ?? outputTail(output);
		results.push({
			name: spec.name,
			binary,
			exitCode,
			status: timedOut ? "timeout" : exitCode === 0 ? "passed" : "failed",
			summary,
			output,
			cleaned: [],
		});
	}

	return { results, cleaned, runnerPath: join(project, runner) };
}

/** Render matrix results as a human/LLM-readable report. */
export function formatMatrixReport(
	project: string,
	runner: string,
	matrix: { results: ImplResult[]; cleaned: string[] },
): string {
	const parts: string[] = [];
	parts.push(`cl_test_matrix: project=${project} runner=${runner}`);
	if (matrix.cleaned.length > 0) {
		parts.push(`  cleaned ${matrix.cleaned.length} stale artifact(s): ${matrix.cleaned.map((c) => c.split("/").pop()).join(", ")}`);
	}
	const ran = matrix.results.filter((r) => r.status !== "skipped");
	const passed = ran.filter((r) => r.status === "passed").length;
	const failed = ran.filter((r) => r.status === "failed").length;
	const timedOut = ran.filter((r) => r.status === "timeout").length;
	const skipped = matrix.results.length - ran.length;

	for (const r of matrix.results) {
		const mark =
			r.status === "passed" ? "PASS" :
			r.status === "failed" ? "FAIL" :
			r.status === "timeout" ? "TIMEOUT" : "SKIP";
		parts.push(`  [${mark}] ${r.name}${r.binary ? ` (${r.binary})` : ""}${r.exitCode !== null ? ` exit ${r.exitCode}` : ""}`);
		// Indent the summary (parser output or tail) under each impl.
		for (const line of r.summary.split("\n")) {
			parts.push(`        ${line}`);
		}
	}
	parts.push(
		`  summary: ${passed} passed, ${failed} failed, ${timedOut} timed out, ${skipped} skipped (of ${matrix.results.length})`,
	);
	return parts.join("\n");
}

/** Write a full-output dump for later inspection; returns the path. */
export function dumpOutput(project: string, name: string, output: string): string {
	const path = join(tmpdir(), `cl-test-matrix-${name}-${Date.now()}.log`);
	writeFileSync(path, output);
	return path;
}
