import { marked } from 'marked'
import yaml from 'js-yaml'

import { modelLabel, formatDuration } from './model-badge.js'

export interface GenerationInfo {
	model: string
	durationMs: number
}

function escapeHtml(str: string): string {
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;')
}

type Frontmatter = Record<string, unknown>

function parseFrontmatter(markdown: string): { fm: Frontmatter | null; body: string } {
	const match = markdown.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$/)
	if (!match) return { fm: null, body: markdown }
	const fmText = match[1] ?? ''
	const bodyText = match[2] ?? ''
	try {
		const parsed = yaml.load(fmText)
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return { fm: parsed as Frontmatter, body: bodyText }
		}
	} catch {
		// fall through to no-frontmatter handling
	}
	return { fm: null, body: markdown }
}

function stripWikilinks(text: string): string {
	return text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label || target)
}

function extractYouTubeId(url: string): string | null {
	const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/)
	return m?.[1] ?? null
}

function isImageUrl(url: string): boolean {
	return /\.(png|jpe?g|gif|webp|svg|avif)(\?|#|$)/i.test(url)
}

function deriveDescription(body: string, fm: Frontmatter | null): string {
	if (fm && typeof fm.description === 'string' && fm.description.trim()) {
		return fm.description.trim().slice(0, 200)
	}
	const stripped = body
		.replace(/^#.*$/gm, '')
		.replace(/!\[[^\]]*\]\([^)]+\)/g, '')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/[*_`>#-]/g, '')
		.trim()
	const firstPara = stripped.split(/\n\s*\n/).find(p => p.trim().length > 20) ?? stripped
	return firstPara.slice(0, 200).trim()
}

function renderPropertyValue(value: unknown): string {
	if (Array.isArray(value)) {
		return value.map(v => `<span class="prop-tag">${escapeHtml(stripWikilinks(String(v)))}</span>`).join('')
	}
	if (value instanceof Date) {
		const iso = value.toISOString().slice(0, 10)
		return `<span class="prop-date">${iso}</span>`
	}
	if (typeof value === 'string') {
		const trimmed = value.trim()
		if (/^https?:\/\//i.test(trimmed) && !/\s/.test(trimmed)) {
			return `<a class="prop-link" href="${escapeHtml(trimmed)}" target="_blank" rel="noopener noreferrer">${escapeHtml(trimmed)}</a>`
		}
		return `<span class="prop-text">${escapeHtml(stripWikilinks(trimmed))}</span>`
	}
	if (value === null || value === undefined) return ''
	return `<span class="prop-text">${escapeHtml(String(value))}</span>`
}

function renderProperties(fm: Frontmatter): string {
	const entries = Object.entries(fm).filter(([, v]) => v !== undefined && v !== null && v !== '')
	if (entries.length === 0) return ''
	const rows = entries.map(([key, value]) => `
		<div class="prop-row">
			<span class="prop-key">${escapeHtml(key)}</span>
			<span class="prop-value">${renderPropertyValue(value)}</span>
		</div>`).join('')
	return `<section class="properties" aria-label="Properties">${rows}</section>`
}

function getHeroYouTubeId(fm: Frontmatter | null): string | null {
	if (!fm) return null
	const source = typeof fm.source === 'string' ? fm.source : null
	if (!source) return null
	return extractYouTubeId(source)
}

function renderHeroEmbed(heroYtId: string | null): string {
	if (!heroYtId) return ''
	return `<div class="hero-embed video"><iframe src="https://www.youtube.com/embed/${heroYtId}" title="Video" frameborder="0" loading="lazy" allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`
}

function transformYouTubeImages(html: string, suppressId: string | null): string {
	return html.replace(
		/<img\b[^>]*\bsrc="(https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)[^"]+)"[^>]*>/g,
		(match, src: string) => {
			const id = extractYouTubeId(src)
			if (!id) return match
			if (suppressId && id === suppressId) return ''
			return `<div class="inline-embed video"><iframe src="https://www.youtube.com/embed/${id}" title="Video" frameborder="0" loading="lazy" allowfullscreen></iframe></div>`
		}
	)
}

function transformNonImageEmbeds(html: string): string {
	// Marked rendered <img> for any URL in ![alt](url). If the URL doesn't look like an image, drop the tag (we already surfaced source via hero).
	return html.replace(
		/<img\b[^>]*\bsrc="(https?:\/\/[^"]+)"[^>]*>/g,
		(match, src: string) => {
			if (isImageUrl(src)) return match
			if (extractYouTubeId(src)) return match // already handled by transformYouTubeImages
			return ''
		}
	)
}

function stripLeadingTitle(md: string, title: string): string {
	const normalize = (s: string) => s.trim().toLowerCase().replace(/\.md$/i, '').replace(/\s+/g, ' ')
	const target = normalize(title)
	if (!target) return md
	const lines = md.split(/\r?\n/)
	let idx = 0
	while (idx < lines.length && lines[idx]?.trim() === '') idx += 1
	const line = lines[idx]
	if (!line) return md
	const h1 = line.match(/^#\s+(.+?)\s*$/)
	if (h1 && normalize(h1[1] ?? '') === target) {
		return lines.slice(idx + 1).join('\n').replace(/^\s*\n/, '')
	}
	return md
}

function preprocessMarkdown(md: string): string {
	// Strip wikilinks in body — they reference Obsidian-internal pages.
	return md.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, label: string | undefined) => label || target)
}

function cleanDisplayTitle(title: string): string {
	return title.replace(/\.md$/i, '').trim()
}

function renderBody(body: string, heroYtId: string | null): string {
	marked.setOptions({ gfm: true, breaks: false })
	const html = marked.parse(preprocessMarkdown(body), { async: false }) as string
	return transformNonImageEmbeds(transformYouTubeImages(html, heroYtId))
}

function encodeMarkdownForScriptTag(md: string): string {
	// Prevent </script> from terminating the embedded text/markdown script tag.
	return md.replace(/<\/script/gi, '<\\/script')
}

function buildDownloadFileName(title: string): string {
	const cleaned = cleanDisplayTitle(title)
		.replace(/[\\/:*?"<>|]+/g, '')
		.trim()
	return (cleaned || 'clip') + '.md'
}

export function renderMarkdownShell(markdown: string, title: string, generation?: GenerationInfo): string {
	const displayTitle = cleanDisplayTitle(title)
	const { fm, body } = parseFrontmatter(markdown)
	const dedupedBody = stripLeadingTitle(body, displayTitle)
	const safeTitle = escapeHtml(displayTitle)
	const description = escapeHtml(deriveDescription(dedupedBody, fm))
	const propertiesHtml = fm ? renderProperties(fm) : ''
	const heroYtId = getHeroYouTubeId(fm)
	const heroHtml = renderHeroEmbed(heroYtId)
	const bodyHtml = renderBody(dedupedBody, heroYtId)
	const encodedMarkdown = encodeMarkdownForScriptTag(markdown)
	const downloadName = escapeHtml(buildDownloadFileName(displayTitle))
	const generationBadgeHtml = generation
		? `<span class="generation-badge" title="Generated with ${escapeHtml(modelLabel(generation.model))} in ${formatDuration(generation.durationMs)}"><span class="generation-badge-dot"></span>${escapeHtml(modelLabel(generation.model))}<span class="generation-badge-sep">·</span>${formatDuration(generation.durationMs)}</span>`
		: ''

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle}</title>
<meta name="description" content="${description}">
<meta property="og:title" content="${safeTitle}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="article">
<style>
	:root {
		--bg: #fdfdfb;
		--fg: #1a1a1a;
		--muted: #6b6b6b;
		--accent: #3086e8;
		--rule: #e6e3dc;
		--code-bg: #f4f1ea;
		--surface: #ffffff;
	}
	@media (prefers-color-scheme: dark) {
		:root {
			--bg: #1e1e1e;
			--fg: #e4e4e7;
			--muted: #a1a1aa;
			--accent: #3086e8;
			--rule: #2e2e2e;
			--code-bg: #212121;
			--surface: #212121;
		}
	}
	* { box-sizing: border-box; }
	html { -webkit-font-smoothing: antialiased; }
	body {
		margin: 0;
		background: var(--bg);
		color: var(--fg);
		font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
		font-size: 17px;
		line-height: 1.7;
	}
	main {
		max-width: 720px;
		margin: 0 auto;
		padding: 3rem 1.5rem 6rem;
	}
	.clip-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		font-size: 0.75rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--muted);
		margin-bottom: 1.5rem;
		flex-wrap: wrap;
	}
	.clip-meta-left {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.clip-toolbar {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		letter-spacing: normal;
		text-transform: none;
	}
	.clip-toolbar button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 6px 10px;
		font-size: 12px;
		font-family: inherit;
		color: var(--fg);
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: 4px;
		cursor: pointer;
		transition: background-color 120ms ease, border-color 120ms ease;
	}
	.clip-toolbar button:hover {
		border-color: var(--accent);
		color: var(--accent);
	}
	.clip-toolbar button.is-success {
		border-color: var(--accent);
		color: var(--accent);
	}
	.clip-toolbar svg {
		width: 14px;
		height: 14px;
		stroke: currentColor;
		fill: none;
		stroke-width: 1.75;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.generation-badge {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px;
		font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
		font-size: 11px;
		letter-spacing: normal;
		text-transform: none;
		color: var(--muted);
		background: var(--surface);
		border: 1px solid var(--rule);
		border-radius: 999px;
		margin-right: 8px;
	}
	.generation-badge-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--accent);
	}
	.generation-badge-sep { opacity: 0.4; }
	h1.page-title {
		font-size: 2rem;
		line-height: 1.2;
		font-weight: 600;
		letter-spacing: -0.01em;
		margin: 0 0 1.5rem;
	}
	.properties {
		display: grid;
		grid-template-columns: minmax(100px, 140px) 1fr;
		gap: 0.6rem 1.2rem;
		padding: 1rem 1.2rem;
		border: 1px solid var(--rule);
		margin: 0 0 2rem;
		font-size: 0.95rem;
	}
	.prop-row { display: contents; }
	.prop-key {
		color: var(--muted);
		font-size: 0.85rem;
		padding-top: 2px;
	}
	.prop-value { color: var(--fg); display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; }
	.prop-link { color: var(--accent); word-break: break-all; text-decoration: underline; text-underline-offset: 2px; }
	.prop-tag {
		display: inline-block;
		padding: 1px 8px;
		border: 1px solid var(--rule);
		font-size: 0.8rem;
		color: var(--muted);
	}
	.prop-date { color: var(--fg); font-variant-numeric: tabular-nums; }
	.hero-embed, .inline-embed {
		position: relative;
		width: 100%;
		aspect-ratio: 16 / 9;
		margin: 0 0 2rem;
		background: #000;
		overflow: hidden;
	}
	.inline-embed { margin: 1.5rem 0; }
	.hero-embed iframe, .inline-embed iframe {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		border: 0;
	}
	h1, h2, h3, h4 {
		font-weight: 600;
		line-height: 1.25;
		margin: 2.2em 0 0.6em;
	}
	h2 { font-size: 1.4rem; }
	h3 { font-size: 1.15rem; }
	p { margin: 1em 0; }
	a { color: var(--accent); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; }
	a:hover { text-decoration-thickness: 2px; }
	img { max-width: 100%; height: auto; margin: 1.5em 0; }
	blockquote { margin: 1.5em 0; padding: 0.2em 0 0.2em 1.2em; border-left: 3px solid var(--accent); color: var(--muted); }
	code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.92em; background: var(--code-bg); padding: 0.15em 0.4em; border-radius: 3px; }
	pre { background: var(--code-bg); padding: 1em 1.2em; overflow-x: auto; font-size: 0.92em; line-height: 1.5; }
	pre code { background: none; padding: 0; }
	hr { border: 0; border-top: 1px solid var(--rule); margin: 3em 0; }
	ul, ol { padding-left: 1.4em; }
	li { margin: 0.4em 0; }
	table { border-collapse: collapse; width: 100%; margin: 1.5em 0; font-size: 0.95em; }
	th, td { padding: 0.6em 0.8em; border-bottom: 1px solid var(--rule); text-align: left; }
	th { font-weight: 600; }
</style>
</head>
<body>
<main>
<div class="clip-meta">
	<span class="clip-meta-left">
		${generationBadgeHtml}
		<span>Shared via Local Web Clipper</span>
	</span>
	<div class="clip-toolbar" role="toolbar" aria-label="Page actions">
		<button type="button" data-clip-action="copy-md" aria-label="Copy Markdown">
			<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"></path></svg>
			<span data-clip-label="copy-md">Copy MD</span>
		</button>
		<button type="button" data-clip-action="copy-link" aria-label="Copy link">
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.72"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.72-1.72"></path></svg>
			<span data-clip-label="copy-link">Copy link</span>
		</button>
		<button type="button" data-clip-action="download-md" aria-label="Download Markdown">
			<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12"></path><path d="m7 10 5 5 5-5"></path><path d="M5 21h14"></path></svg>
			<span data-clip-label="download-md">Download .md</span>
		</button>
	</div>
</div>
<h1 class="page-title">${safeTitle}</h1>
${propertiesHtml}
${heroHtml}
${bodyHtml}
</main>
<script id="source-md" type="text/markdown">${encodedMarkdown}</script>
<script>
(function () {
	var FILE_NAME = '${downloadName}';
	var src = document.getElementById('source-md');
	var markdown = src ? src.textContent || '' : '';

	function flash(btn, label, originalLabel) {
		btn.classList.add('is-success');
		var labelEl = btn.querySelector('[data-clip-label]');
		if (labelEl) labelEl.textContent = label;
		setTimeout(function () {
			btn.classList.remove('is-success');
			if (labelEl) labelEl.textContent = originalLabel;
		}, 1400);
	}

	function copyText(text) {
		if (navigator.clipboard && window.isSecureContext) {
			return navigator.clipboard.writeText(text);
		}
		return new Promise(function (resolve, reject) {
			try {
				var ta = document.createElement('textarea');
				ta.value = text;
				ta.style.position = 'fixed';
				ta.style.top = '-1000px';
				document.body.appendChild(ta);
				ta.focus();
				ta.select();
				var ok = document.execCommand('copy');
				document.body.removeChild(ta);
				ok ? resolve() : reject(new Error('execCommand failed'));
			} catch (err) { reject(err); }
		});
	}

	function downloadMarkdown() {
		var blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
		var url = URL.createObjectURL(blob);
		var a = document.createElement('a');
		a.href = url;
		a.download = FILE_NAME;
		document.body.appendChild(a);
		a.click();
		setTimeout(function () {
			document.body.removeChild(a);
			URL.revokeObjectURL(url);
		}, 0);
	}

	document.querySelectorAll('.clip-toolbar button').forEach(function (btn) {
		var action = btn.getAttribute('data-clip-action');
		var labelEl = btn.querySelector('[data-clip-label]');
		var originalLabel = labelEl ? labelEl.textContent : '';
		btn.addEventListener('click', function () {
			if (action === 'copy-md') {
				copyText(markdown).then(function () { flash(btn, 'Copied', originalLabel); }).catch(function () { flash(btn, 'Failed', originalLabel); });
			} else if (action === 'copy-link') {
				copyText(window.location.href).then(function () { flash(btn, 'Copied', originalLabel); }).catch(function () { flash(btn, 'Failed', originalLabel); });
			} else if (action === 'download-md') {
				downloadMarkdown();
				flash(btn, 'Downloaded', originalLabel);
			}
		});
	});
})();
</script>
</body>
</html>`
}
