import { customAlphabet } from 'nanoid'

const MAX_BASE_LENGTH = 60
const COMBINING_MARKS = /[̀-ͯ]/g
const slugSuffix = customAlphabet('abcdefghijkmnpqrstuvwxyz23456789', 6)

export function makeSlug(title: string | undefined): string {
	const base = (title ?? '')
		.toLowerCase()
		.normalize('NFKD')
		.replace(COMBINING_MARKS, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, MAX_BASE_LENGTH)
		.replace(/-+$/g, '')

	const suffix = slugSuffix()
	return base.length > 0 ? `${base}-${suffix}` : suffix
}
