import type { MovieSummary, ProviderConfig } from '../types/movie'
import { getAllProviders, searchMovies } from './apiEngine'

export interface PersonSearchResult {
  personName: string
  description?: string
  matchedTitles: string[]
  movies: MovieSummary[]
}

const personCache = new Map<string, PersonSearchResult>()
const avatarCache = new Map<string, string | null>()

async function queryWikiPageImages(
  lang: 'en' | 'vi',
  titles: string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  if (titles.length === 0) return result

  // MediaWiki supports up to 50 titles per batch request
  const unique = Array.from(new Set(titles)).slice(0, 40)
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=pageimages&pithumbsize=180&redirects=1&format=json&origin=*&titles=${encodeURIComponent(
    unique.join('|'),
  )}`

  try {
    const res = await fetch(url)
    if (!res.ok) return result
    const data = (await res.json()) as {
      query?: {
        normalized?: Array<{ from: string; to: string }>
        redirects?: Array<{ from: string; to: string }>
        pages?: Record<string, { title?: string; thumbnail?: { source?: string } }>
      }
    }

    const pages = Object.values(data.query?.pages ?? {})
    const titleToThumb = new Map<string, string>()
    for (const p of pages) {
      if (p.title && p.thumbnail?.source) {
        titleToThumb.set(p.title.toLowerCase(), p.thumbnail.source)
      }
    }

    // Build reverse lookup through redirects & normalizations
    const aliasToFinal = new Map<string, string>()
    for (const n of data.query?.normalized ?? []) {
      aliasToFinal.set(n.from.toLowerCase(), n.to.toLowerCase())
    }
    for (const r of data.query?.redirects ?? []) {
      aliasToFinal.set(r.from.toLowerCase(), r.to.toLowerCase())
    }

    for (const orig of unique) {
      let cur = orig.toLowerCase()
      for (let i = 0; i < 3; i += 1) {
        const next = aliasToFinal.get(cur)
        if (!next) break
        cur = next
      }
      const thumb = titleToThumb.get(cur)
      if (thumb) {
        result.set(orig.toLowerCase(), thumb)
      }
    }
  } catch {
    // Silent fallback
  }

  return result
}

async function queryTvMazeAvatar(name: string): Promise<string | null> {
  try {
    const res = await fetch(
      `https://api.tvmaze.com/search/people?q=${encodeURIComponent(name)}`,
    )
    if (!res.ok) return null
    const list = (await res.json()) as Array<{
      person?: { name?: string; image?: { medium?: string; original?: string } | null }
    }>
    const target = name.trim().toLowerCase()
    const exact = list.find(
      (item) =>
        item.person?.name?.trim().toLowerCase() === target &&
        (item.person.image?.medium || item.person.image?.original),
    )
    if (exact?.person?.image) {
      return exact.person.image.medium || exact.person.image.original || null
    }
    const partial = list.find(
      (item) =>
        item.person?.name?.toLowerCase().includes(target) &&
        (item.person.image?.medium || item.person.image?.original),
    )
    return partial?.person?.image?.medium || partial?.person?.image?.original || null
  } catch {
    return null
  }
}

/**
 * Batch-fetches real headshot thumbnails for actors & directors:
 * 1. EN + VI Wikipedia batch (fast 1-request lookup)
 * 2. Wikipedia "(actor)/(actress)/(director)" disambiguation batch
 * 3. TVMaze People API fallback for supporting cast without Wikipedia photos
 */
export async function fetchPersonAvatars(names: string[]): Promise<Record<string, string>> {
  const cleanNames = Array.from(new Set(names.map((n) => n.trim()).filter(Boolean)))
  const out: Record<string, string> = {}
  const missing: string[] = []

  for (const name of cleanNames) {
    const key = name.toLowerCase()
    if (avatarCache.has(key)) {
      const cached = avatarCache.get(key)
      if (cached) out[name] = cached
    } else {
      missing.push(name)
    }
  }

  if (missing.length === 0) return out

  // Step 1: Parallel batch on EN + VI Wikipedia
  const [enMap, viMap] = await Promise.all([
    queryWikiPageImages('en', missing),
    queryWikiPageImages('vi', missing),
  ])

  const afterStep1: string[] = []
  for (const name of missing) {
    const key = name.toLowerCase()
    const url = enMap.get(key) || viMap.get(key)
    if (url) {
      avatarCache.set(key, url)
      out[name] = url
    } else {
      afterStep1.push(name)
    }
  }

  // Step 2: Wikipedia disambiguation pass
  const afterStep2: string[] = []
  if (afterStep1.length > 0) {
    const disambigTitles: string[] = []
    for (const name of afterStep1.slice(0, 15)) {
      disambigTitles.push(`${name} (actor)`, `${name} (actress)`, `${name} (director)`)
    }
    const disambigMap = await queryWikiPageImages('en', disambigTitles)
    for (const name of afterStep1) {
      const key = name.toLowerCase()
      const url =
        disambigMap.get(`${key} (actor)`) ||
        disambigMap.get(`${key} (actress)`) ||
        disambigMap.get(`${key} (director)`)
      if (url) {
        avatarCache.set(key, url)
        out[name] = url
      } else {
        afterStep2.push(name)
      }
    }
  }

  // Step 3: TVMaze People API fallback for remaining supporting cast
  if (afterStep2.length > 0) {
    const tvTargets = afterStep2.slice(0, 12)
    const tvResults = await Promise.allSettled(tvTargets.map((n) => queryTvMazeAvatar(n)))
    tvResults.forEach((res, idx) => {
      const name = tvTargets[idx]
      const key = name.toLowerCase()
      const url = res.status === 'fulfilled' ? res.value : null
      avatarCache.set(key, url)
      if (url) out[name] = url
    })
  }

  return out
}

async function fetchWikidataPerson(query: string): Promise<{
  qid: string
  label: string
  description?: string
} | null> {
  for (const lang of ['vi', 'en']) {
    const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
      query,
    )}&language=${lang}&format=json&origin=*&limit=5`
    try {
      const res = await fetch(url)
      if (!res.ok) continue
      const data = (await res.json()) as {
        search?: Array<{ id: string; label?: string; description?: string }>
      }
      const items = data.search ?? []
      // Prefer entities whose description mentions actor/actress/director/filmmaker/diễn viên/đạo diễn
      const personHit =
        items.find((it) =>
          /(actor|actress|director|filmmaker|diễn viên|đạo diễn|nghệ sĩ|ca sĩ)/i.test(
            it.description ?? '',
          ),
        ) ?? items[0]
      if (personHit?.id) {
        return {
          qid: personHit.id,
          label: personHit.label || query,
          description: personHit.description,
        }
      }
    } catch {
      // Try next language
    }
  }
  return null
}

async function fetchFilmographyTitles(qid: string): Promise<string[]> {
  // Query both cast member (P161) and director (P57), preferring Vietnamese & English labels
  const sparql = `
    SELECT DISTINCT ?filmLabelVi ?filmLabelEn ?year WHERE {
      { ?film wdt:P161 wd:${qid} . } UNION { ?film wdt:P57 wd:${qid} . }
      OPTIONAL { ?film wdt:P577 ?date . BIND(YEAR(?date) AS ?year) }
      OPTIONAL { ?film rdfs:label ?filmLabelVi . FILTER(LANG(?filmLabelVi) = "vi") }
      OPTIONAL { ?film rdfs:label ?filmLabelEn . FILTER(LANG(?filmLabelEn) = "en") }
    }
    ORDER BY DESC(?year)
    LIMIT 24
  `
  const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`
  const res = await fetch(url, {
    headers: { Accept: 'application/sparql-results+json' },
  })
  if (!res.ok) return []

  const data = (await res.json()) as {
    results?: {
      bindings?: Array<{
        filmLabelVi?: { value: string }
        filmLabelEn?: { value: string }
      }>
    }
  }

  const seen = new Set<string>()
  const titles: string[] = []

  for (const row of data.results?.bindings ?? []) {
    const vi = row.filmLabelVi?.value?.trim()
    const en = row.filmLabelEn?.value?.trim()
    // Prefer Vietnamese title first, fallback to English title
    const candidate = vi || en
    if (!candidate || /^Q\d+$/.test(candidate)) continue
    const norm = candidate.toLowerCase()
    if (!seen.has(norm)) {
      seen.add(norm)
      titles.push(candidate)
    }
    if (titles.length >= 12) break
  }

  return titles
}

/**
 * Searches playable movies by Actor or Director name:
 * 1. Resolves the person's filmography via Wikidata (CORS-enabled, keyless, vi+en).
 * 2. Cross-searches those film titles against KKPhim / active providers in parallel.
 * 3. Deduplicates and returns immediately playable MovieSummary results.
 */
export async function searchMoviesByPerson(
  personQuery: string,
  providers: ProviderConfig[] = getAllProviders(),
): Promise<PersonSearchResult> {
  const clean = personQuery.trim()
  const cacheKey = clean.toLowerCase()
  const cached = personCache.get(cacheKey)
  if (cached) return cached

  const primaryProvider = providers[0]
  const person = await fetchWikidataPerson(clean)

  if (!person) {
    // Fallback: direct keyword search just in case
    const fallback = primaryProvider ? await searchMovies(primaryProvider, clean, 1) : { items: [] }
    return {
      personName: clean,
      matchedTitles: [],
      movies: fallback.items,
    }
  }

  const titles = await fetchFilmographyTitles(person.qid)
  if (titles.length === 0) {
    return {
      personName: person.label,
      description: person.description,
      matchedTitles: [],
      movies: [],
    }
  }

  // Cross-search up to 10 film titles against primary provider in parallel
  const targets = titles.slice(0, 10)
  const settled = await Promise.allSettled(
    targets.map((title) => searchMovies(primaryProvider, title, 1)),
  )

  const seenSlugs = new Set<string>()
  const movies: MovieSummary[] = []

  settled.forEach((res, idx) => {
    if (res.status !== 'fulfilled') return
    const searchedTitle = targets[idx].toLowerCase()
    const items = res.value.items
    // Pick best matching items (exact/partial title match first, max 2 per title)
    const ranked = [...items].sort((a, b) => {
      const aMatch =
        a.name.toLowerCase().includes(searchedTitle) ||
        a.originName.toLowerCase().includes(searchedTitle)
      const bMatch =
        b.name.toLowerCase().includes(searchedTitle) ||
        b.originName.toLowerCase().includes(searchedTitle)
      return Number(bMatch) - Number(aMatch)
    })

    for (const item of ranked.slice(0, 2)) {
      if (!seenSlugs.has(item.slug)) {
        seenSlugs.add(item.slug)
        movies.push(item)
      }
    }
  })

  const result: PersonSearchResult = {
    personName: person.label,
    description: person.description,
    matchedTitles: titles,
    movies,
  }
  personCache.set(cacheKey, result)
  return result
}
