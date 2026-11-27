import { load } from 'cheerio';
import type { ContentCategory, DiscoveryResult, MediaFormat } from '@repo/shared';

const sports = [
  { name: 'FanCode', domain: 'fancode.com', url: 'https://www.fancode.com/', paths: /^\/(?:(?:[^/]+\/tour\/[^/]+\/matches\/[^/]+\/(?:live-match-info|live|highlights))|live|schedule)\/?$/, keywords: /\b(cricket|fancode|formula 1|f1|motogp|tennis|golf|football)\b/i },
  { name: 'NBA', domain: 'nba.com', url: 'https://www.nba.com/watch/featured', paths: /^\/(?:watch|game|games)(?:\/|$)/, keywords: /\b(nba|basketball|lakers|celtics|warriors|knicks|wnba)\b/i },
  { name: 'UFC Fight Pass', domain: 'ufcfightpass.com', url: 'https://ufcfightpass.com/', paths: /^\//, keywords: /\b(ufc|mma|octagon|fight night|fight pass|prelims)\b/i },
  { name: 'UFC', domain: 'ufc.com', url: 'https://www.ufc.com/events', paths: /^\/(?:event|events|watch)(?:\/|$)/, keywords: /\b(ufc|mma|octagon)\b/i },
  { name: 'ESPN', domain: 'espn.com', url: 'https://www.espn.com/watch/', paths: /^\/watch(?:\/|$)/, keywords: /\b(espn|nfl|college football|mlb|baseball)\b/i },
  { name: 'UEFA.tv', domain: 'uefa.tv', url: 'https://www.uefa.tv/', paths: /^\//, keywords: /\b(uefa|champions league|europa league|euro|football|soccer)\b/i },
  { name: 'DAZN', domain: 'dazn.com', url: 'https://www.dazn.com/', paths: /^\//, keywords: /\b(dazn|boxing)\b/i },
  { name: 'F1 TV', domain: 'f1tv.formula1.com', url: 'https://f1tv.formula1.com/', paths: /^\//, keywords: /\b(f1|formula 1|grand prix)\b/i },
  { name: 'JioHotstar', domain: 'hotstar.com', url: 'https://www.hotstar.com/in/sports', paths: /^\/(?:in\/)?sports(?:\/|$)/, keywords: /\b(ipl|cricket|hotstar|premier league)\b/i },
  { name: 'ICC.tv', domain: 'icc-cricket.com', url: 'https://www.icc-cricket.com/icc-tv', paths: /^\/(?:icc-tv|tv)(?:\/|$)/, keywords: /\b(icc|cricket|t20|odi)\b/i },
];

const films = [
  { name: 'JustWatch', domain: 'justwatch.com', paths: /^\/[a-z]{2}\/movie\/[^/]+\/?$/ },
  { name: 'Apple TV', domain: 'tv.apple.com', paths: /^\/(?:[a-z]{2}\/)?movie\// },
  { name: 'Apple TV', domain: 'itunes.apple.com', paths: /^\/(?:[a-z]{2}\/)?movie\// },
  { name: 'Netflix', domain: 'netflix.com', paths: /^\/(?:[a-z]{2}\/)?title\/\d+/ },
  { name: 'Prime Video', domain: 'primevideo.com', paths: /^\/(?:detail|gp\/video\/detail)\// },
  { name: 'Disney+', domain: 'disneyplus.com', paths: /^\/(?:[a-z]{2}\/)?(?:movies|browse)\// },
];

function secureUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function matchesDomain(url: URL, domain: string) {
  return url.hostname === domain || url.hostname === 'www.' + domain;
}

export function approvedUrl(value: unknown) {
  const url = secureUrl(value);
  const origins = (process.env.MEDIA_ORIGINS || '').split(',').map(origin => origin.trim());
  return url && origins.includes(url.origin) ? url.href : null;
}

function providerFor(url: URL) {
  return [...sports, ...films].find(item => matchesDomain(url, item.domain) && item.paths.test(url.pathname));
}

function youtubeId(url: URL) {
  let id: string | null = null;
  if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
  else if (matchesDomain(url, 'youtube.com') || url.hostname === 'm.youtube.com') {
    id = url.pathname === '/watch' ? url.searchParams.get('v') : url.pathname.match(/^\/(?:live|shorts|embed)\/([^/]+)$/)?.[1] ?? null;
  }
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

function youtubeUrl(id: string) {
  return 'https://www.youtube.com/watch?v=' + id;
}

export function roomSource(format: unknown, value: unknown) {
  if (format === 'mp4' || format === 'hls') return approvedUrl(value);
  const url = secureUrl(value);
  if (!url || url.port) return null;
  if (format === 'youtube') {
    const id = youtubeId(url);
    return id ? youtubeUrl(id) : null;
  }
  if (format === 'external' && providerFor(url)) {
    url.hash = '';
    url.search = '';
    return url.href;
  }
  return null;
}

function clean(value: unknown, max = 200) {
  return typeof value === 'string' ? load(value.slice(0, 1500), {}, false).text().replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

async function request(url: URL, headers?: Record<string, string>) {
  const response = await fetch(url, { redirect: 'error', headers, signal: AbortSignal.timeout(6500) });
  if (!response.ok) throw new Error('Discovery upstream failed');
  return response;
}

async function readHtml(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let html = '';
  try {
    while (html.length < 3_000_000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return html;
}

function titleFromSlug(slug: string) {
  return slug.split('-').map(word => word === 'ufc' ? 'UFC' : word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}

const providerCache = new Map<string, { expires: number; results: Promise<DiscoveryResult[]> }>();

async function scanProvider(provider: typeof sports[number]) {
  const cached = providerCache.get(provider.domain);
  if (cached && cached.expires > Date.now()) return cached.results;
  const results = (async () => {
    const $ = load(await readHtml(await request(new URL(provider.url))));
    $('svg, script, style').remove();
    return $('a[href]').toArray().flatMap(link => {
      const element = $(link);
      const href = element.attr('href')!;
      let url: URL;
      try { url = new URL(href, provider.url); } catch { return []; }
      if (!matchesDomain(url, provider.domain) || url.pathname.length <= 1 || !provider.paths.test(url.pathname)) return [];
      const normalized = roomSource('external', url.href);
      const label = element.attr('aria-label') || element.attr('title') || element.find('[aria-label]').first().attr('aria-label');
      const text = element.find('*').addBack().contents().toArray()
        .flatMap(node => node.type === 'text' ? [node.data] : []).join(' ');
      const eventSlug = provider.domain === 'ufc.com' ? url.pathname.match(/^\/event\/([\w-]+)$/)?.[1] : undefined;
      const title = eventSlug ? titleFromSlug(eventSlug) : clean(label || text)
        .replace(/^Match:\s*/i, '').replace(/\.?\s*Status:.*$/i, '').trim();
      if (/^(home|featured|watch|games|schedule|view details|see all games)$/i.test(title)) return [];
      if (!normalized || title.length < 4 || title.length > 160) return [];
      return [{ title, url: normalized, provider: provider.name, format: 'external' as const }];
    });
  })().catch(error => { providerCache.delete(provider.domain); throw error; });
  providerCache.set(provider.domain, { expires: Date.now() + 90_000, results });
  return results;
}

async function sportsCatalog(query: string) {
  const crawled = await Promise.allSettled([sports[0], sports[1], sports[3]].map(scanProvider));
  if (crawled.every(result => result.status === 'rejected')) throw new Error('Sports catalogs unavailable');
  const terms = query.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(word => !/^(vs|v|live|watch|stream|the|on|match|game|replay)$/.test(word)) ?? [];
  const ranked = crawled.flatMap(result => result.status === 'fulfilled' ? result.value : [])
    .map(result => {
      const words = new Set((result.title + ' ' + result.url.replace(/^https:\/\/[^/]+/, '') + ' ' + result.provider).toLowerCase().match(/[\p{L}\p{N}]+/gu));
      return { result, score: terms.filter(term => words.has(term)).length };
    }).filter(({ score }) => terms.length > 0 && score >= Math.min(terms.length, Math.ceil(terms.length * .65)))
    .sort((a, b) => b.score - a.score).map(({ result }) => result);
  return ranked;
}

function sportsDirectory(query: string): DiscoveryResult[] {
  return sports.filter(provider => provider.keywords.test(query)).map(provider => ({
    title: provider.name, provider: provider.name, url: provider.url, format: 'external', directory: true,
  }));
}

async function webSearch(category: ContentCategory, query: string, key: string) {
  const domains = category === 'sports' ? sports.map(item => item.domain) : category === 'movies' ? films.map(item => item.domain) : ['youtube.com', 'youtu.be'];
  if (category === 'sports') {
    for (const origin of (process.env.MEDIA_ORIGINS || '').split(',')) {
      const url = secureUrl(origin.trim());
      if (url) domains.push(url.hostname);
    }
  }
  const endpoint = new URL('https://api.search.brave.com/res/v1/web/search');
  const intent = category === 'sports' ? 'watch stream' : category === 'movies' ? 'watch movie' : 'video';
  const safeQuery = query.replace(/[^\p{L}\p{N}\s'&-]/gu, ' ').replace(/\s+/g, ' ').trim();
  const terms = safeQuery + ' ' + intent;
  const sites: string[] = [];
  for (const domain of new Set(domains)) {
    const site = 'site:' + domain;
    if (terms.length + [...sites, site].join(' OR ').length > 390) break;
    sites.push(site);
  }
  endpoint.search = new URLSearchParams({
    q: terms + ' (' + sites.join(' OR ') + ')',
    count: '15', result_filter: 'web', safesearch: 'moderate', country: country(),
  }).toString();
  const { web } = await (await request(endpoint, { 'X-Subscription-Token': key, Accept: 'application/json' })).json() as {
    web?: { results?: { title?: string; description?: string; url?: string }[] };
  };
  return (web?.results ?? []).flatMap<DiscoveryResult>(result => {
    const url = secureUrl(result.url);
    const title = clean(result.title);
    if (!url || !title) return [];
    const id = category === 'youtube' ? youtubeId(url) : null;
    if (id) return [{ title, url: youtubeUrl(id), provider: 'YouTube', format: 'youtube', image: 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' }];
    if (category === 'youtube') return [];
    const provider = providerFor(url);
    const format: MediaFormat = url.pathname.toLowerCase().endsWith('.m3u8') ? 'hls' : url.pathname.toLowerCase().endsWith('.mp4') ? 'mp4' : 'external';
    if (category === 'movies' && !films.some(item => item === provider)) return [];
    if (category === 'sports' && format === 'external' && !sports.some(item => item === provider)) return [];
    const normalized = roomSource(format, url.href);
    return normalized ? [{ title, url: normalized, format, provider: provider?.name ?? url.hostname, description: clean(result.description, 240) }] : [];
  });
}

function country() {
  const value = process.env.DISCOVERY_COUNTRY?.toUpperCase();
  return value && /^[A-Z]{2}$/.test(value) ? value : 'IN';
}

async function youtubeSearch(query: string, key: string): Promise<DiscoveryResult[]> {
  const endpoint = new URL('https://www.googleapis.com/youtube/v3/search');
  endpoint.search = new URLSearchParams({ key, q: query, type: 'video', part: 'snippet', maxResults: '12',
    videoEmbeddable: 'true', videoSyndicated: 'true', safeSearch: 'moderate', regionCode: country() }).toString();
  const { items } = await (await request(endpoint)).json() as {
    items?: { id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string; description?: string } }[];
  };
  return (items ?? []).flatMap(({ id, snippet }) => {
    const video = id?.videoId;
    if (!video || !/^[\w-]{11}$/.test(video)) return [];
    return [{
      title: clean(snippet?.title) || 'YouTube video', provider: clean(snippet?.channelTitle) || 'YouTube',
      description: clean(snippet?.description, 240), format: 'youtube', url: youtubeUrl(video),
      image: 'https://i.ytimg.com/vi/' + video + '/mqdefault.jpg',
    }];
  });
}

async function movieSearch(query: string): Promise<DiscoveryResult[]> {
  const endpoint = new URL('/' + country().toLowerCase() + '/search', 'https://www.justwatch.com');
  endpoint.searchParams.set('q', query);
  const $ = load(await readHtml(await request(endpoint)));
  return $('a[href*="/movie/"]').toArray().flatMap(link => {
    const element = $(link);
    const href = element.attr('href')!;
    let candidate: URL;
    try { candidate = new URL(href, endpoint); } catch { return []; }
    if (!matchesDomain(candidate, 'justwatch.com')) return [];
    candidate.search = '';
    const url = roomSource('external', candidate.href);
    if (!url) return [];
    const image = element.find('img').first();
    const poster = secureUrl(image.attr('src'));
    const slug = candidate.pathname.split('/').filter(Boolean).at(-1)!;
    const title = clean(element.attr('title') || image.attr('alt') || element.text()) || titleFromSlug(slug);
    return [{ title, url, format: 'external', provider: 'JustWatch', image: poster?.hostname === 'images.justwatch.com' ? poster.href : undefined }];
  });
}

export async function discover(category: ContentCategory, query: string) {
  const braveKey = process.env.BRAVE_SEARCH_API_KEY;
  const youtubeKey = process.env.YOUTUBE_DATA_API_KEY;
  const sources: Promise<DiscoveryResult[]>[] = [];
  if (braveKey && (category !== 'youtube' || !youtubeKey)) sources.push(webSearch(category, query, braveKey));
  if (category === 'youtube' && youtubeKey) sources.push(youtubeSearch(query, youtubeKey));
  if (category === 'sports') sources.push(sportsCatalog(query));
  if (category === 'movies') sources.push(movieSearch(query));
  const completed = await Promise.allSettled(sources);
  const found = completed.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  const unique = new Set<string>();
  const results = found.filter(result => {
    if (unique.has(result.url)) return false;
    unique.add(result.url);
    return true;
  }).slice(0, 12);
  return {
    results,
    providers: category === 'sports' ? sportsDirectory(query) : [],
    limited: category === 'youtube' ? sources.length === 0
      : category === 'sports' && (!braveKey || completed[0]?.status === 'rejected'),
    unavailable: completed.length > 0 && completed.every(result => result.status === 'rejected'),
  };
}
