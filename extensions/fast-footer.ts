import type { ExtensionAPI, ExtensionContext, FooterComponent } from "@earendil-works/pi-coding-agent";
import type { ProactiveCompactionSettings } from "./auto-compact.ts";
import type { FastModeController, FastServiceTier } from "./fast.ts";
import { type PauseController, pauseController } from "./pause.ts";

const FAST_FOOTER_PATCH = Symbol.for("@izhimu/pi-cliproxyapi-provider/fast-footer-patch");

// omp's bundled pi-coding-agent has no FooterComponent export, so the class is
// injected at activation via a guarded dynamic import instead of a static
// named import (which would fail ESM validation on omp). Undefined = no-op.
type FooterComponentClass = { prototype: FooterComponent };
let FooterComponentRuntime: FooterComponentClass | undefined;
export function setFooterComponentClass(cls: FooterComponentClass | undefined): void {
	FooterComponentRuntime = cls;
}
const FAST_REFRESH_STATUS_KEY = "cliproxyapi-fast-refresh";
// Orange labels: truecolor #ffa500, xterm 214
const ORANGE_TRUECOLOR = "\x1b[38;2;255;165;0m";
const ORANGE_256 = "\x1b[38;5;214m";
const FG_RESET = "\x1b[39m";

interface MutableModel {
	id: string;
	provider: string;
	reasoning: boolean;
	thinking?: unknown;
	contextWindow: number;
}

interface FooterSessionLike {
	state: {
		model?: MutableModel;
		thinkingLevel?: string;
	};
	autoCompactionEnabled?: boolean;
}

interface FooterComponentLike {
	session?: FooterSessionLike;
	autoCompactEnabled?: boolean;
}

interface FooterPatchState {
	controllers: Set<FastFooterController>;
	originalRender: FooterComponent["render"];
	patchedRender: FooterComponent["render"];
}

type PatchableFooterPrototype = FooterComponent & {
	[FAST_FOOTER_PATCH]?: FooterPatchState;
};

export function formatFastModelStatus(
	modelName: string,
	supportsReasoning: boolean,
	thinkingLevel: string,
	fastLabel?: string,
	pausedLabel?: string,
): string {
	let status = modelName;
	if (supportsReasoning) {
		status += thinkingLevel === "off" ? " • thinking off" : ` • ${thinkingLevel}`;
	}
	if (fastLabel) {
		status += ` • ${fastLabel}`;
	}
	if (pausedLabel) {
		status += ` • ${pausedLabel}`;
	}
	return status;
}

/** Colorize status labels in orange (distinct from yellow warning/fast). */
export function formatOrangeLabel(theme: { getColorMode?: () => string } | undefined, text: string): string {
	if (!theme) return text;
	const ansi = theme.getColorMode?.() === "truecolor" ? ORANGE_TRUECOLOR : ORANGE_256;
	return `${ansi}${text}${FG_RESET}`;
}

function installFooterPatch(controller: FastFooterController): void {
	if (!FooterComponentRuntime) return;
	const prototype = FooterComponentRuntime.prototype as PatchableFooterPrototype;
	let patchState = prototype[FAST_FOOTER_PATCH];
	if (!patchState) {
		const originalRender = prototype.render;
		patchState = {
			controllers: new Set(),
			originalRender,
			patchedRender(this: FooterComponent, width: number): string[] {
				const footer = this as unknown as FooterComponentLike;
				const session = footer.session;
				const model = session?.state.model;
				let activeController: FastFooterController | undefined;
				if (model) {
					for (const candidate of patchState?.controllers ?? []) {
						if (candidate.isProviderModel(model)) {
							activeController = candidate;
							break;
						}
					}
				}
				if (!model || !activeController) {
					return originalRender.call(this, width);
				}

				const originalId = model.id;
				const originalReasoning = model.reasoning;
				const originalThinking = model.thinking;
				const originalContextWindow = model.contextWindow;
				const tier = activeController.getServiceTierFor(model);
				if (tier || activeController.isPaused()) {
					model.id = activeController.formatModelStatus(
						originalId,
						originalReasoning,
						session?.state.thinkingLevel ?? "off",
						tier,
					);
					model.reasoning = false;
					if (originalThinking !== undefined) model.thinking = undefined;
				}
				model.contextWindow = activeController.getDisplayContextWindow(
					originalContextWindow,
					session?.autoCompactionEnabled ?? footer.autoCompactEnabled ?? false,
				);
				try {
					return originalRender.call(this, width);
				} finally {
					model.id = originalId;
					model.reasoning = originalReasoning;
					if (originalThinking !== undefined) model.thinking = originalThinking;
					model.contextWindow = originalContextWindow;
				}
			},
		};
		prototype[FAST_FOOTER_PATCH] = patchState;
		prototype.render = patchState.patchedRender;
	}
	patchState.controllers.add(controller);
}

function removeFooterPatch(controller: FastFooterController): void {
	if (!FooterComponentRuntime) return;
	const prototype = FooterComponentRuntime.prototype as PatchableFooterPrototype;
	const patchState = prototype[FAST_FOOTER_PATCH];
	if (!patchState) return;

	patchState.controllers.delete(controller);
	if (patchState.controllers.size > 0) return;
	if (prototype.render === patchState.patchedRender) {
		prototype.render = patchState.originalRender;
	}
	delete prototype[FAST_FOOTER_PATCH];
}

/** Adds the active speed label to pi's built-in model status without replacing the footer. */
export class FastFooterController {
	private activeContext: ExtensionContext | undefined;
	private patchInstalled = false;

	constructor(
		private readonly providerId: string,
		private readonly fastMode: FastModeController,
		private readonly resolveCompactionSettings: () => ProactiveCompactionSettings | undefined = () => undefined,
		private readonly pauseMode: PauseController = pauseController,
	) {}

	register(pi: ExtensionAPI): void {
		pi.on("session_start", (_event, ctx) => {
			if (ctx.mode !== "tui") return;
			this.activeContext = ctx;
			if (this.patchInstalled) return;
			installFooterPatch(this);
			this.patchInstalled = true;
		});
		pi.on("session_shutdown", () => {
			this.activeContext = undefined;
			if (!this.patchInstalled) return;
			removeFooterPatch(this);
			this.patchInstalled = false;
		});
	}

	formatModelStatus(
		modelName: string,
		supportsReasoning: boolean,
		thinkingLevel: string,
		tier?: FastServiceTier,
	): string {
		const theme = this.activeContext?.ui.theme;
		const label = tier === "ultrafast" ? "Ultra Fast" : "fast";
		const fastLabel = tier ? (theme?.fg("warning", label) ?? label) : undefined;
		const pausedLabel = this.isPaused() ? formatOrangeLabel(theme, "paused") : undefined;
		return formatFastModelStatus(modelName, supportsReasoning, thinkingLevel, fastLabel, pausedLabel);
	}

	isProviderModel(model: MutableModel): boolean {
		return model.provider === this.providerId;
	}

	getServiceTierFor(model: MutableModel): FastServiceTier | undefined {
		return this.isProviderModel(model) ? this.fastMode.getServiceTierFor(model.id) : undefined;
	}

	isPaused(): boolean {
		return this.pauseMode.isEnabled();
	}

	getDisplayContextWindow(contextWindow: number, autoCompactEnabled: boolean): number {
		const settings = this.resolveCompactionSettings();
		if (!autoCompactEnabled || !settings || !Number.isFinite(settings.reserveTokens) || settings.reserveTokens < 0) {
			return contextWindow;
		}
		const availableContextWindow = contextWindow - settings.reserveTokens;
		return availableContextWindow > 0 ? availableContextWindow : contextWindow;
	}

	refresh(ctx: ExtensionContext): void {
		if (ctx.mode !== "tui") return;
		ctx.ui.setStatus(FAST_REFRESH_STATUS_KEY, undefined);
	}
}
