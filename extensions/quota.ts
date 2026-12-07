import { type ExtensionAPI, type ExtensionContext, readStoredCredential } from "@earendil-works/pi-coding-agent";

// Part C: this month's Copilot credits from GitHub, with the GitHub token of pi's github-copilot login.
const COPILOT = "github-copilot";
const URL = "https://api.github.com/copilot_internal/user";
const UNKNOWN = "Copilot credits ?";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

async function fetchQuota(): Promise<string> {
	const login = readStoredCredential(COPILOT);
	// github.com only (pi stores no domain, or "github.com" if typed); an enterprise login counts as a failure.
	if (login?.type !== "oauth" || (login.enterpriseUrl || "github.com") !== "github.com") throw new Error("no github.com Copilot login");
	const res = await fetch(URL, {
		headers: { Authorization: `Bearer ${login.refresh}`, Accept: "application/json" },
		signal: AbortSignal.timeout(10_000),
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const body: unknown = await res.json();
	const snapshots = isRecord(body) ? body.quota_snapshots : undefined;
	const premium = isRecord(snapshots) ? snapshots.premium_interactions : undefined;
	if (!isRecord(premium) || !isCount(premium.credits_used) || !isCount(premium.entitlement)) throw new Error("unexpected response");
	const n = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });
	return `Copilot ${n(premium.credits_used)} / ${n(premium.entitlement)}`;
}

export default function copilotQuota(pi: ExtensionAPI) {
	let latest = 0;
	// Runs in the background, so it never holds up startup or a reply. Only the newest fetch updates the footer.
	function refresh(ctx: ExtensionContext) {
		const id = ++latest;
		fetchQuota()
			.catch(() => UNKNOWN)
			.then((text) => id === latest && ctx.ui.setStatus("quota", text))
			.catch(() => {}); // the session ended meanwhile
	}
	pi.on("session_start", (_e, ctx) => refresh(ctx));
	pi.on("session_shutdown", () => {
		latest++;
	});
	pi.on("message_end", (e, ctx) => {
		if (e.message.role === "assistant" && e.message.provider === COPILOT) refresh(ctx);
	});
}
