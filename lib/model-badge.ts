const MODEL_LABELS: Record<string, string> = {
	'anthropic/claude-opus-4-7':   'Claude Opus 4.7',
	'anthropic/claude-sonnet-4-6': 'Claude Sonnet 4.6',
	'anthropic/claude-haiku-4-5':  'Claude Haiku 4.5',
	'openai/gpt-5':                'OpenAI GPT-5',
	'openai/gpt-5-mini':           'OpenAI GPT-5 mini',
	'openai/gpt-oss-120b':         'GPT-OSS 120B',
	'openai/gpt-oss-20b':          'GPT-OSS 20B',
	'deepseek/deepseek-v4-pro':    'DeepSeek v4 Pro',
	'deepseek/deepseek-v4-flash':  'DeepSeek v4 Flash',
}

export function modelLabel(modelId: string): string {
	return MODEL_LABELS[modelId] ?? modelId
}

export function formatDuration(ms: number): string {
	const total = Math.max(0, Math.round(ms / 1000))
	const m = Math.floor(total / 60)
	const s = total % 60
	return m > 0 ? `${m}:${s.toString().padStart(2, '0')}` : `${s}s`
}

/**
 * Returns a self-contained HTML snippet for a small "Generated with X · Y" pill.
 * Used as a fixed-position badge for AI-generated HTML pages (injected before </body>).
 */
export function renderFloatingModelBadge(modelId: string, durationMs: number): string {
	const label = modelLabel(modelId)
	const time = formatDuration(durationMs)
	return `
<style>
	.wcs-model-badge {
		position: fixed;
		top: 12px;
		right: 12px;
		z-index: 9999;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 11px;
		line-height: 1;
		color: #3d3d39;
		background: rgba(255, 255, 255, 0.92);
		backdrop-filter: blur(8px);
		-webkit-backdrop-filter: blur(8px);
		border: 1px solid rgba(0, 0, 0, 0.08);
		border-radius: 999px;
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
		text-decoration: none;
		user-select: none;
	}
	.wcs-model-badge::before {
		content: '';
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: #3086e8;
	}
	.wcs-model-badge .wcs-model-badge-sep {
		opacity: 0.4;
	}
	@media (prefers-color-scheme: dark) {
		.wcs-model-badge {
			color: #a1a1aa;
			background: rgba(33, 33, 33, 0.85);
			border-color: rgba(255, 255, 255, 0.08);
		}
	}
</style>
<div class="wcs-model-badge" title="Generated with ${label} in ${time}">
	<span>${label}</span>
	<span class="wcs-model-badge-sep">·</span>
	<span>${time}</span>
</div>`
}
