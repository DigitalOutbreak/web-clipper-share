import type { VercelRequest, VercelResponse } from '@vercel/node'
import { list } from '@vercel/blob'

export const config = {
	runtime: 'nodejs',
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,200}$/

function notFoundPage(): string {
	return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Not found</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
	body { margin: 0; min-height: 100vh; display: grid; place-items: center;
		font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #fdfdfb; color: #1a1a1a; }
	@media (prefers-color-scheme: dark) { body { background: #14130f; color: #ebe7dd; } }
	main { text-align: center; padding: 2rem; }
	h1 { font-family: Georgia, serif; font-size: 2.4rem; margin: 0 0 0.4em; }
	p { color: #6b6b6b; margin: 0; }
</style></head>
<body><main><h1>Clip not found</h1><p>The link may have expired or never existed.</p></main></body></html>`
}

function sendNotFound(res: VercelResponse): void {
	res.setHeader('content-type', 'text/html; charset=utf-8')
	res.status(404).send(notFoundPage())
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
	const slug = typeof req.query.slug === 'string' ? req.query.slug : Array.isArray(req.query.slug) ? req.query.slug[0] : undefined

	if (!slug || !SLUG_PATTERN.test(slug)) {
		sendNotFound(res)
		return
	}

	const pathname = `clips/${slug}.html`

	let blobUrl: string | null = null
	try {
		const { blobs } = await list({ prefix: pathname, limit: 1 })
		const match = blobs.find(b => b.pathname === pathname)
		if (match) blobUrl = match.url
	} catch {
		res.status(502).send('Storage error')
		return
	}

	if (!blobUrl) {
		sendNotFound(res)
		return
	}

	const blobResponse = await fetch(blobUrl)
	if (!blobResponse.ok) {
		sendNotFound(res)
		return
	}

	const body = await blobResponse.text()
	res.setHeader('content-type', 'text/html; charset=utf-8')
	res.setHeader('cache-control', 'public, max-age=300, s-maxage=86400, stale-while-revalidate=86400')
	res.status(200).send(body)
}
