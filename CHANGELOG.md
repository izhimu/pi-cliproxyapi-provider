# Changelog

## [1.5.1-2] - 2026-12-04

### Fixed

- **oh-my-pi install failure**: `fast-footer.ts` statically imported the `FooterComponent` value from `@earendil-works/pi-coding-agent`, but omp's bundled module has no such export (UI renderers moved to pi-tui), so ESM validation rejected the whole extension at install. The import is now type-only; the class is injected at activation through a guarded dynamic import and the footer patch is a no-op when the host lacks it (omp). pi behavior is unchanged.

### Testing

- TypeScript, Biome, and all 235 Vitest tests pass; the omp simulation now also strips `FooterComponent` from the mocked host module and asserts tui `session_start`/`session_shutdown` stay no-ops.

## [1.5.1-1] - 2026-12-04

### Changed

- Sync upstream 1.5.1 Decisions classifier registration: catalog entries with `supports_decisions: true` are kept despite `visibility: "hide"`, carry a cached `decisions` capability flag, are excluded from Fast service-tier handling, and register as `openai-decisions` classifier models on pi.
- Dual-host adaptation: the `builtinProviders` probe from `@earendil-works/pi-ai/providers/all` is a guarded dynamic import because oh-my-pi's bundled pi-ai has no such subpath and its `registerProvider` has no `classifiers` field; on omp, decisions models are skipped at registration (the pre-1.5.1 behavior) while chat models are unaffected.

### Testing

- TypeScript, Biome, and all 235 Vitest tests pass, including the ported upstream Decisions registration/cache regression and a new omp regression proving decisions models are dropped without a `classifiers` key when classifier support is unavailable.

## [1.5.0-1] - 2026-11-19

### Changed

- Sync upstream 1.4.26 GPT Responses prompt-cache preservation and 1.5.0 Ultra Fast mode, including service-tier selection, footer labels, configuration parsing, commands, and documentation.
- Preserve the dual-host provider registration, Bun compatibility, model cache, and bounded recovery behavior while merging upstream changes.

### Fixed

- Normalize retry errors before OMP's read-only `message_end` notification instead of returning an ignored message replacement.
- Use OMP's final `agent_end` for TPS settlement and proactive-compaction cleanup; `session_stop` can precede the last usage or trigger a continuation.
- Pass the active model to Pi's current `getCompactionSettings(model)` API while retaining OMP settings compatibility.

### Testing

- TypeScript, Biome, and all 233 Vitest tests pass, including prompt-cache, Ultra Fast, OMP stream normalization, final settlement, and model-specific compaction regressions.

## [1.4.25-1] - 2026-11-17

### Changed

- Sync upstream 1.4.25 Codex module resolution for Pi 1.5, managed installations, subagents, and flat dist layouts.
- Include the underlying protocol loading error when the Codex stream is unavailable.

### Fixed

- Handle OMP `session_stop` settlement for elapsed/TPS reporting and proactive compaction cleanup.
- Suppress duplicate OMP thinking labels and read public session auto-compaction state when patching the footer.
