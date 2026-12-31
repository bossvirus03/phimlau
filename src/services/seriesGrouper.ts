import type { MoviePartRef, MovieSummary } from '../types/movie'

export interface ParsedSeriesTitle {
  baseTitle: string
  baseKey: string
  partNumber: number
  partLabel: string
  hasExplicitPart: boolean
}

const PART_PATTERNS: RegExp[] = [
  // "(Phần 2)", "(Mùa 2)", "(Season 2)", "(Part 2)", "(SS2)", "(P2)", "(P.2)"
  /\s*[([]\s*(?:phần|phan|mùa|mua|season|part|ss|s|p\.?)\s*(\d+)\s*[)\]]\s*$/i,
  // " - Phần 2", ": Phần 2", " Phần 2", " Season 2", " Mùa 2", " Part 2"
  /\s*[-:–—]?\s*\b(?:phần|phan|mùa|mua|season|part|ss)\s*(\d+)\s*$/i,
  // Trailing " P2" / " S2" / " P.2"
  /\s+[-:–—]?\s*(?:p\.?|s)(\d{1,2})\s*$/i,
]

function normalizeKey(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function parseSeriesTitle(name: string): ParsedSeriesTitle {
  const trimmed = name.trim()

  for (const regex of PART_PATTERNS) {
    const match = trimmed.match(regex)
    if (match) {
      const partNum = parseInt(match[1], 10)
      const base = trimmed.slice(0, match.index).replace(/[-:–—\s]+$/, '').trim()
      if (base.length >= 2 && Number.isFinite(partNum) && partNum > 0 && partNum <= 50) {
        return {
          baseTitle: base,
          baseKey: normalizeKey(base),
          partNumber: partNum,
          partLabel: `Phần ${partNum}`,
          hasExplicitPart: true,
        }
      }
    }
  }

  return {
    baseTitle: trimmed,
    baseKey: normalizeKey(trimmed),
    partNumber: 1,
    partLabel: 'Phần 1',
    hasExplicitPart: false,
  }
}

/**
 * Groups multi-season / multi-part movies in a list into a single card with a `parts` array.
 * Preserves original order based on the first appearance of each series.
 */
export function groupMovieList(movies: MovieSummary[]): MovieSummary[] {
  const groupOrder: string[] = []
  const groups = new Map<string, Array<{ movie: MovieSummary; parsed: ParsedSeriesTitle }>>()

  for (const movie of movies) {
    const parsed = parseSeriesTitle(movie.name)
    const key = parsed.baseKey || movie.slug
    const bucket = groups.get(key)
    if (bucket) {
      bucket.push({ movie, parsed })
    } else {
      groupOrder.push(key)
      groups.set(key, [{ movie, parsed }])
    }
  }

  const output: MovieSummary[] = []

  for (const key of groupOrder) {
    const entries = groups.get(key)!
    if (entries.length === 1) {
      output.push(entries[0].movie)
      continue
    }

    // Deduplicate same slug/part inside a group
    const uniqueParts = new Map<string, { movie: MovieSummary; parsed: ParsedSeriesTitle }>()
    for (const entry of entries) {
      const partKey = `${entry.parsed.partNumber}-${entry.movie.slug}`
      if (!uniqueParts.has(partKey)) {
        uniqueParts.set(partKey, entry)
      }
    }

    const sorted = Array.from(uniqueParts.values()).sort(
      (a, b) => a.parsed.partNumber - b.parsed.partNumber,
    )

    // Pick the newest/latest part's poster & metadata as primary representative,
    // or Part 1 if user clicks the grouped card (let's open latest or Part 1 — Part 1 is natural for watching from start, latest poster looks fresh)
    const latest = sorted[sorted.length - 1]
    const first = sorted[0]

    const parts: MoviePartRef[] = sorted.map((e) => ({
      slug: e.movie.slug,
      providerId: e.movie.providerId,
      label: e.parsed.hasExplicitPart ? e.parsed.partLabel : `Phần ${e.parsed.partNumber}`,
      partNumber: e.parsed.partNumber,
      year: e.movie.year || undefined,
    }))

    // Only show grouped title if there are genuinely multiple distinct parts
    if (parts.length > 1) {
      output.push({
        ...latest.movie,
        slug: first.movie.slug,
        providerId: first.movie.providerId,
        name: first.parsed.baseTitle,
        parts,
      })
    } else {
      output.push(first.movie)
    }
  }

  return output
}

/**
 * Given a movie's title and search results for its base title, extracts all matching parts/seasons
 * sorted by part number (Phần 1, Phần 2, Phần 3...).
 */
export function extractMatchingParts(
  currentMovie: { slug: string; providerId: string; name: string; year?: string },
  candidates: MovieSummary[],
): MoviePartRef[] {
  const currentParsed = parseSeriesTitle(currentMovie.name)
  const targetKey = currentParsed.baseKey

  const all: Array<{ slug: string; providerId: string; name: string; year?: string }> = [
    currentMovie,
    ...candidates.filter((c) => c.slug !== currentMovie.slug),
  ]

  const matched = new Map<number, MoviePartRef>()

  for (const item of all) {
    const parsed = parseSeriesTitle(item.name)
    if (parsed.baseKey !== targetKey) continue

    // Prefer keeping the current movie for its own partNumber
    if (!matched.has(parsed.partNumber) || item.slug === currentMovie.slug) {
      matched.set(parsed.partNumber, {
        slug: item.slug,
        providerId: item.providerId,
        label: parsed.hasExplicitPart ? parsed.partLabel : `Phần ${parsed.partNumber}`,
        partNumber: parsed.partNumber,
        year: item.year || undefined,
      })
    }
  }

  return Array.from(matched.values()).sort((a, b) => a.partNumber - b.partNumber)
}
