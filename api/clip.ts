import type { VercelRequest, VercelResponse } from '@vercel/node'
import { put } from '@vercel/blob'
import { generateText, type LanguageModel } from 'ai'
import { gateway } from '@ai-sdk/gateway'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createDeepSeek } from '@ai-sdk/deepseek'

import { makeSlug } from '../lib/slugify.js'
import { renderMarkdownShell } from '../lib/markdown-template.js'
import { HTML_SYSTEM_PROMPT, MARKDOWN_SUMMARY_SYSTEM_PROMPT } from '../lib/prompts.js'
import { renderFloatingModelBadge } from '../lib/model-badge.js'

export const config = {
	runtime: 'nodejs',
	maxDuration: 300,
}

type Mode = 'markdown' | 'markdown-summary' | 'html'
const VALID_MODES: readonly Mode[] = ['markdown', 'markdown-summary', 'html']

const DEFAULT_MODEL = 'anthropic/claude-sonnet-4-6'
const ALLOWED_MODELS: ReadonlySet<string> = new Set([
	'anthropic/claude-opus-4-7',
	'anthropic/claude-sonnet-4-6',
	'anthropic/claude-haiku-4-5',
	'openai/gpt-5',
	'openai/gpt-5-mini',
	'openai/gpt-oss-120b',
	'openai/gpt-oss-20b',
	'deepseek/deepseek-v4-pro',
	'deepseek/deepseek-v4-flash',
])

interface ClipBody {
	markdown?: unknown
	title?: unknown
	mode?: unknown
	sourceUrl?: unknown
	model?: unknown
}

function setCors(res: VercelResponse): void {
	res.setHeader('access-control-allow-origin', '*')
	res.setHeader('access-control-allow-methods', 'POST, OPTIONS')
	res.setHeader('access-control-allow-headers', 'authorization, content-type, x-provider-key')
}

function parseBody(raw: ClipBody): { markdown: string; title: string; mode: Mode; sourceUrl: string | null; model: string } | { error: string } {
	if (typeof raw.markdown !== 'string' || raw.markdown.trim().length === 0) {
		return { error: '`markdown` is required' }
	}
	if (raw.markdown.length > 200_000) {
		return { error: '`markdown` exceeds 200KB limit' }
	}
	const mode: Mode = VALID_MODES.includes(raw.mode as Mode) ? (raw.mode as Mode) : 'markdown'
	const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : 'Untitled clip'
	const sourceUrl = typeof raw.sourceUrl === 'string' && raw.sourceUrl.startsWith('http') ? raw.sourceUrl : null
	const requestedModel = typeof raw.model === 'string' ? raw.model : ''
	const model = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_MODEL
	return { markdown: raw.markdown, title, mode, sourceUrl, model }
}

/**
 * Build a LanguageModel for the requested model id.
 * If `byokKey` is provided, build a direct provider client using that key
 * (bypassing Vercel AI Gateway). Otherwise route through the gateway.
 *
 * SECURITY: the BYOK key must NEVER be logged, persisted, echoed in errors,
 * or sent anywhere besides the provider it belongs to. This function is the
 * only place that touches it.
 */
function buildModel(modelId: string, byokKey: string | undefined): LanguageModel {
	if (!byokKey) return gateway(modelId)

	const [providerPrefix, ...rest] = modelId.split('/')
	const bareModelId = rest.join('/')

	if (providerPrefix === 'anthropic') {
		const anthropic = createAnthropic({ apiKey: byokKey })
		return anthropic(bareModelId)
	}
	if (providerPrefix === 'openai') {
		const openai = createOpenAI({ apiKey: byokKey })
		return openai(bareModelId)
	}
	if (providerPrefix === 'deepseek') {
		const deepseek = createDeepSeek({ apiKey: byokKey })
		return deepseek(bareModelId)
	}
	// Unknown provider prefix — fall back to the gateway rather than leaking the key elsewhere.
	return gateway(modelId)
}

async function summarizeMarkdown(markdown: string, title: string, sourceUrl: string | null, model: string, byokKey: string | undefined): Promise<string> {
	const userMessage = [
		`Title: ${title}`,
		sourceUrl ? `Source URL: ${sourceUrl}` : null,
		'',
		'Source markdown:',
		markdown,
	].filter(Boolean).join('\n')

	const { text } = await generateText({
		model: buildModel(model, byokKey),
		system: MARKDOWN_SUMMARY_SYSTEM_PROMPT,
		prompt: userMessage,
	})
	return text.trim().replace(/^```markdown\s*\n?/i, '').replace(/\n?```\s*$/i, '')
}

function extractHtmlDocument(rawText: string): string | null {
	const text = rawText.trim()

	// Common fence wrappers
	const stripped = text
		.replace(/^```(?:html)?\s*\n?/i, '')
		.replace(/\n?```\s*$/i, '')

	// Find the actual HTML document anywhere in the response (handles model preambles).
	const lower = stripped.toLowerCase()
	const doctypeIdx = lower.indexOf('<!doctype')
	const htmlIdx = lower.indexOf('<html')
	const startIdx = doctypeIdx >= 0 ? doctypeIdx : htmlIdx
	if (startIdx < 0) return null

	// Trim everything before <!doctype/<html
	let doc = stripped.slice(startIdx)

	// If trailing content after </html>, cut it
	const endIdx = doc.toLowerCase().lastIndexOf('</html>')
	if (endIdx >= 0) doc = doc.slice(0, endIdx + '</html>'.length)

	return doc
}

async function generateVisualHtml(markdown: string, title: string, sourceUrl: string | null, model: string, byokKey: string | undefined): Promise<string> {
	const userMessage = [
		`Title: ${title}`,
		sourceUrl ? `Source URL: ${sourceUrl}` : null,
		'',
		'Markdown content:',
		markdown,
	].filter(Boolean).join('\n')

	const { text } = await generateText({
		model: buildModel(model, byokKey),
		system: HTML_SYSTEM_PROMPT,
		prompt: userMessage,
	})

	const doc = extractHtmlDocument(text)
	if (!doc) {
		let preview = text.trim().slice(0, 200).replace(/\s+/g, ' ')
		// Defense-in-depth: if the model echoed back the key somehow, redact it.
		if (byokKey) preview = preview.split(byokKey).join('[REDACTED]')
		// NOTE: model id is safe to log; the byokKey value is NEVER logged.
		console.warn('[clip] model did not return HTML', { model, preview })
		throw new Error(`Model did not return a valid HTML document. First chars: "${preview}…"`)
	}
	return doc
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
	setCors(res)

	if (req.method === 'OPTIONS') {
		// Echo allowed headers for preflight (must include x-provider-key for BYOK)
		res.setHeader('access-control-allow-origin', '*')
		res.setHeader('access-control-allow-methods', 'POST, OPTIONS')
		res.setHeader('access-control-allow-headers', 'authorization, content-type, x-provider-key')
		res.status(204).end()
		return
	}
	if (req.method !== 'POST') {
		res.status(405).json({ error: 'method not allowed' })
		return
	}

	const token = process.env.SHARE_AUTH_TOKEN
	if (!token) {
		res.status(500).json({ error: 'server misconfigured: SHARE_AUTH_TOKEN missing' })
		return
	}
	const auth = req.headers.authorization
	if (auth !== `Bearer ${token}`) {
		res.status(401).json({ error: 'unauthorized' })
		return
	}

	const raw = req.body as ClipBody | undefined
	if (!raw || typeof raw !== 'object') {
		res.status(400).json({ error: 'invalid JSON body' })
		return
	}

	const parsed = parseBody(raw)
	if ('error' in parsed) {
		res.status(400).json({ error: parsed.error })
		return
	}

	// BYOK key arrives via X-Provider-Key header (not body) to keep it out of
	// any accidental body-logging. NEVER log this value or include it in errors.
	const rawByokHeader = req.headers['x-provider-key']
	const byokKey = (Array.isArray(rawByokHeader) ? rawByokHeader[0] : rawByokHeader)?.trim() || undefined

	let html: string
	const generationStart = Date.now()
	try {
		if (parsed.mode === 'html') {
			const aiHtml = await generateVisualHtml(parsed.markdown, parsed.title, parsed.sourceUrl, parsed.model, byokKey)
			const durationMs = Date.now() - generationStart
			const badge = renderFloatingModelBadge(parsed.model, durationMs)
			html = aiHtml.includes('</body>')
				? aiHtml.replace('</body>', `${badge}\n</body>`)
				: aiHtml + badge
		} else if (parsed.mode === 'markdown-summary') {
			const summary = await summarizeMarkdown(parsed.markdown, parsed.title, parsed.sourceUrl, parsed.model, byokKey)
			const durationMs = Date.now() - generationStart
			html = renderMarkdownShell(summary, parsed.title, { model: parsed.model, durationMs })
		} else {
			html = renderMarkdownShell(parsed.markdown, parsed.title)
		}
	} catch (err) {
		const rawMessage = err instanceof Error ? err.message : 'render failed'
		// Defense-in-depth: scrub the BYOK key from any error string before it
		// leaves the function. Even if a provider SDK throws an error that
		// contains the key (unlikely but possible), we replace it.
		const message = byokKey
			? rawMessage.split(byokKey).join('[REDACTED]')
			: rawMessage
		res.status(502).json({ error: `render failed: ${message}` })
		return
	}

	const slug = makeSlug(parsed.title)
	const pathname = `clips/${slug}.html`

	try {
		await put(pathname, html, {
			access: 'public',
			addRandomSuffix: false,
			contentType: 'text/html; charset=utf-8',
			cacheControlMaxAge: 60 * 60 * 24 * 365,
		})
	} catch (err) {
		const message = err instanceof Error ? err.message : 'blob put failed'
		res.status(502).json({ error: `storage failed: ${message}` })
		return
	}

	const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host
	const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? 'https'
	const origin = host ? `${proto}://${host}` : ''
	const shareUrl = `${origin}/c/${slug}`

	res.status(200).json({ slug, url: shareUrl, mode: parsed.mode, model: parsed.model })
}
