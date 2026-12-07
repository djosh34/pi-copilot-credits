// Runs real pi in RPC mode with no account. test/offline.ts sends every request to the fake server below,
// which plays both GitHub (/api.github.com/...) and Copilot (/api.individual.githubcopilot.com/...).
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const QUOTA = "/api.github.com/copilot_internal/user";
const CHAT = "/api.individual.githubcopilot.com/chat/completions";
const ext = (name: string) => resolve(import.meta.dir, name);
const credits = ext("../extensions/credits.ts");
const quota = ext("../extensions/quota.ts");

type Quota = "ok" | "fail" | "hang";
let quotaReplies: Quota[] = [];
const hits: string[] = [];

// A reply of 100,000 input and 1,000 output tokens: $0.21 at pi's Gemini 4 Argon prices, so 21 credits.
const chunk = (delta: object, finish: string | null, usage?: object) =>
	`data: ${JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }], usage })}\n\n`;
const reply =
	chunk({ role: "assistant", content: "pong" }, null) +
	chunk({}, "stop", { prompt_tokens: 100_000, completion_tokens: 1_000, total_tokens: 101_000 }) +
	"data: [DONE]\n\n";

const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	idleTimeout: 0,
	fetch(req) {
		const path = new URL(req.url).pathname;
		hits.push(path);
		if (path === CHAT) return new Response(reply, { headers: { "content-type": "text/event-stream" } });
		if (path !== QUOTA) return new Response("not found", { status: 404 });
		const answer = quotaReplies.shift() ?? "fail";
		if (answer === "hang") return new Promise<Response>(() => {});
		if (answer === "fail") return new Response("boom", { status: 500 });
		return Response.json({ quota_snapshots: { premium_interactions: { credits_used: 1088, entitlement: 1500 } } });
	},
});
const dirs: string[] = [];
afterAll(() => {
	server.stop(true);
	for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const apiKey = { type: "api_key", key: "fake" };
const oauth = (extra: object = {}) => ({ type: "oauth", refresh: "gho_fake", access: "tid=fake", expires: 9e15, ...extra });

type Status = { key: string; text: string | undefined };
type Run = {
	statuses: Status[];
	texts: (key: string) => (string | undefined)[];
	waitFor: (done: (r: Run) => boolean) => Promise<void>;
	prompt: () => void;
	stop: () => void;
};

function startPi(auth: object, extensions: string[]): Run {
	const dir = mkdtempSync(join(tmpdir(), "pi-copilot-credits-test-"));
	dirs.push(dir);
	writeFileSync(join(dir, "auth.json"), JSON.stringify({ "github-copilot": auth }));
	const args = ["--mode", "rpc", "--no-session", "--offline", "-e", ext("offline.ts"), ...extensions.flatMap((e) => ["-e", e])];
	const proc = Bun.spawn([process.env.PI_BIN ?? "pi", ...args, "--model", "github-copilot/gemini-4-argon"], {
		cwd: dir,
		stdin: "pipe",
		stdout: "pipe",
		stderr: "inherit",
		env: {
			PATH: process.env.PATH ?? "",
			HOME: dir,
			PI_CODING_AGENT_DIR: dir,
			PI_OFFLINE: "1",
			FAKE_PORT: String(server.port),
			// Second guard: anything that skips test/offline.ts goes to a closed port, not the internet.
			NODE_USE_ENV_PROXY: "1",
			HTTP_PROXY: "http://127.0.0.1:9",
			HTTPS_PROXY: "http://127.0.0.1:9",
			NO_PROXY: "127.0.0.1",
		},
	});
	const run: Run = {
		statuses: [],
		texts: (key) => run.statuses.filter((s) => s.key === key).map((s) => s.text),
		async waitFor(done) {
			const deadline = Date.now() + 15_000;
			while (!done(run)) {
				if (Date.now() > deadline) throw new Error(`timed out; statuses: ${JSON.stringify(run.statuses)}`);
				await Bun.sleep(20);
			}
		},
		prompt() {
			proc.stdin.write(`${JSON.stringify({ type: "prompt", message: "ping" })}\n`);
			proc.stdin.flush();
		},
		stop: () => proc.kill(),
	};
	(async () => {
		let buffered = "";
		for await (const bytes of proc.stdout) {
			buffered += new TextDecoder().decode(bytes);
			const lines = buffered.split("\n");
			buffered = lines.pop() ?? "";
			for (const line of lines) {
				const event: { type?: string; method?: string; statusKey?: string; statusText?: string } = JSON.parse(line);
				if (event.type === "agent_settled") run.statuses.push({ key: "settled", text: undefined });
				if (event.method === "setStatus" && event.statusKey) run.statuses.push({ key: event.statusKey, text: event.statusText });
			}
		}
	})();
	return run;
}

const settled = (n: number) => (r: Run) => r.texts("settled").length >= n;

test("credits: Copilot cost × 100, last reply in brackets, no HTTP call of its own", async () => {
	hits.length = 0;
	const pi = startPi(apiKey, [credits]);
	await pi.waitFor((r) => r.texts("credits").length >= 1);
	pi.prompt();
	await pi.waitFor(settled(1));
	pi.prompt();
	await pi.waitFor(settled(2));
	pi.stop();
	expect(pi.texts("credits")).toEqual(["0 credits", "21 credits (+21)", "42 credits (+21)"]);
	expect(hits).toEqual([CHAT, CHAT]);
});

test("quota: used / allowance at start, refreshed after a Copilot reply, ? when that fails", async () => {
	hits.length = 0;
	quotaReplies = ["ok", "fail"];
	const pi = startPi(oauth(), [quota]);
	await pi.waitFor((r) => r.texts("quota").length >= 1);
	pi.prompt();
	await pi.waitFor((r) => r.texts("quota").length >= 2);
	pi.stop();
	expect(pi.texts("quota")).toEqual(["Copilot 1,088 / 1,500", "Copilot credits ?"]);
	expect(hits).toEqual([QUOTA, CHAT, QUOTA]);
});

test("quota: a login that names github.com as its domain counts as github.com", async () => {
	hits.length = 0;
	quotaReplies = ["ok"];
	const pi = startPi(oauth({ enterpriseUrl: "github.com" }), [quota]);
	await pi.waitFor((r) => r.texts("quota").length >= 1);
	pi.stop();
	expect(pi.texts("quota")).toEqual(["Copilot 1,088 / 1,500"]);
	expect(hits).toEqual([QUOTA]);
});

test("quota: ? and no request without a github.com login", async () => {
	for (const auth of [apiKey, oauth({ enterpriseUrl: "github.example.com" })]) {
		hits.length = 0;
		const pi = startPi(auth, [quota]);
		await pi.waitFor((r) => r.texts("quota").length >= 1);
		pi.stop();
		expect(pi.texts("quota")).toEqual(["Copilot credits ?"]);
		expect(hits).toEqual([]);
	}
});

test("a hanging quota fetch blocks neither startup nor a reply, and credits work the same", async () => {
	hits.length = 0;
	quotaReplies = ["hang", "hang"];
	const pi = startPi(oauth(), [credits, quota]);
	await pi.waitFor((r) => r.texts("credits").length >= 1);
	pi.prompt();
	await pi.waitFor(settled(1));
	pi.stop();
	expect(pi.texts("credits")).toEqual(["0 credits", "21 credits (+21)"]);
	expect(pi.texts("quota")).toEqual([]);
	expect(hits).toEqual([QUOTA, CHAT, QUOTA]);
});
