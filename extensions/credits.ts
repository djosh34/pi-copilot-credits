import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

// Part A: pi's own cost of this session's Copilot replies, in credits. 1 credit = $0.01. No HTTP call.
const COPILOT = "github-copilot";
const credits = (dollars: number) => (dollars * 100).toLocaleString("en-US", { maximumFractionDigits: 1 });

function show(ctx: ExtensionContext) {
	if (ctx.model?.provider !== COPILOT) return ctx.ui.setStatus("credits", undefined);
	const costs = ctx.sessionManager
		.getEntries()
		.flatMap((e) =>
			e.type === "message" && e.message.role === "assistant" && e.message.provider === COPILOT ? [e.message.usage.cost.total] : [],
		);
	const total = costs.reduce((sum, cost) => sum + cost, 0);
	const last = costs.at(-1);
	ctx.ui.setStatus("credits", `${credits(total)} credits${last === undefined ? "" : ` (+${credits(last)})`}`);
}

export default function copilotCredits(pi: ExtensionAPI) {
	pi.on("session_start", (_e, ctx) => show(ctx));
	pi.on("model_select", (_e, ctx) => show(ctx));
	// turn_end runs after the reply is saved to the session.
	pi.on("turn_end", (_e, ctx) => show(ctx));
}
