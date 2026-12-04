import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG_FILE_NAME, loadModelsCache } from "../extensions/lib.ts";

// Simulate oh-my-pi: its bundled pi-ai has no `providers/all` subpath, so the
// dynamic import in resolveDecisionsClassify rejects at module resolution.
vi.mock("@earendil-works/pi-ai/providers/all", () => {
	throw new Error("Cannot find module '@earendil-works/pi-ai/providers/all'");
});

// Simulate oh-my-pi: its bundled pi-coding-agent exports no FooterComponent
// (UI renderers moved to pi-tui), so the dynamic probe must yield undefined
// and the footer patch must stay a no-op.
vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
	const mod = await importOriginal<Record<string, unknown>>();
	const { FooterComponent: _omitted, ...rest } = mod;
	return rest;
});

import providerExtension from "../extensions/index.ts";

const tempPaths: string[] = [];

afterEach(() => {
	while (tempPaths.length > 0) {
		const path = tempPaths.pop();
		if (path) rmSync(path, { recursive: true, force: true });
	}
});

describe("decisions models without host classifier support (omp)", () => {
	it("drops decisions models from registration and omits the classifiers key", async () => {
		const agentDir = mkdtempSync(join(tmpdir(), "pi-cliproxyapi-omp-decisions-"));
		tempPaths.push(agentDir);
		const baseUrl = "http://127.0.0.1:8317";
		writeFileSync(join(agentDir, CONFIG_FILE_NAME), JSON.stringify({ baseUrl, apiKey: "key" }), "utf8");

		const models = [
			{
				slug: "ticket-router",
				display_name: "ticket-router",
				input_modalities: ["text"],
				supports_decisions: true,
				visibility: "hide",
			},
			{ slug: "plain-chat", display_name: "plain-chat", input_modalities: ["text"] },
		];
		const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			if (String(input).includes("models.dev")) return Response.json({});
			return Response.json({ models });
		});
		const listeners = new Map<string, Array<(...args: unknown[]) => unknown>>();
		const pi = {
			registerCommand: vi.fn(),
			unregisterProvider: vi.fn(),
			registerProvider: vi.fn(),
			on: vi.fn((event: string, handler: (...args: unknown[]) => unknown) => {
				const list = listeners.get(event) ?? [];
				list.push(handler);
				listeners.set(event, list);
			}),
		} as unknown as ExtensionAPI;

		const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
		const envNames = [
			"CLIPROXYAPI_API_KEY",
			"CLIPROXYAPI_BASE_URL",
			"CLIPROXYAPI_PROVIDER_ID",
			"CLIPROXYAPI_PROVIDER_NAME",
		] as const;
		const previousEnv = new Map(envNames.map((name) => [name, process.env[name]]));
		process.env.PI_CODING_AGENT_DIR = agentDir;
		for (const name of envNames) delete process.env[name];
		try {
			await providerExtension(pi);
			const [, config] = vi.mocked(pi.registerProvider).mock.calls.at(-1)!;
			expect(config.models?.map(({ id }) => id)).toEqual(["plain-chat"]);
			expect("classifiers" in config).toBe(false);
			// The capability is still cached so a later pi host can register it.
			const diskCache = loadModelsCache(agentDir, baseUrl);
			expect(diskCache?.models.find((model) => model.id === "ticket-router")?.decisions).toBe(true);
			// Footer patch is a no-op without FooterComponent: tui session_start
			// and session_shutdown must not throw.
			const tuiCtx = { mode: "tui", ui: { setStatus: vi.fn(), notify: vi.fn() } };
			for (const handler of listeners.get("session_start") ?? []) {
				await handler({ type: "session_start" }, tuiCtx);
			}
			for (const handler of listeners.get("session_shutdown") ?? []) {
				await handler({ type: "session_shutdown" }, tuiCtx);
			}
		} finally {
			if (previousAgentDir === undefined) {
				delete process.env.PI_CODING_AGENT_DIR;
			} else {
				process.env.PI_CODING_AGENT_DIR = previousAgentDir;
			}
			for (const [name, value] of previousEnv) {
				if (value === undefined) {
					delete process.env[name];
				} else {
					process.env[name] = value;
				}
			}
			fetchMock.mockRestore();
		}
	});
});
