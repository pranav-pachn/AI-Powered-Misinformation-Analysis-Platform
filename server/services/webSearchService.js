import * as cheerio from 'cheerio';
import {
  assertNotPrivateHost,
  canonicalizeUrl,
  extractArticleMetadata,
  extractRelevantPassages,
  fetchHtml,
  validateAndNormalizeUrl,
} from './urlExtractService.js';
import { normalizeIsoDateOrNull } from './claimExtractorService.js';

const DEFAULT_SEARCH_TIMEOUT_MS = 7000;

function getSearchTimeoutMs(env = process.env) {
  const parsed = Number(env.SEARCH_TIMEOUT_MS);
  if (Number.isFinite(parsed) && parsed >= 1000 && parsed <= 30000) {
    return parsed;
  }
  return DEFAULT_SEARCH_TIMEOUT_MS;
}

class WebSearchProviderError extends Error {
  constructor(message, { statusCode = null, rateLimited = false, authError = false, retryAfterSeconds = null } = {}) {
    super(message);
    this.name = 'WebSearchProviderError';
    this.statusCode = statusCode;
    this.rateLimited = rateLimited;
    this.authError = authError;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function extractDomain(urlString) {
  try {
    return new URL(urlString).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function getWebSearchConfig(env = process.env) {
  if (env.TAVILY_API_KEY) {
    return { configured: true, provider: 'tavily', apiKey: env.TAVILY_API_KEY };
  }
  if (env.SERPER_API_KEY) {
    return { configured: true, provider: 'serper', apiKey: env.SERPER_API_KEY };
  }
  if (env.BRAVE_SEARCH_API_KEY) {
    return { configured: true, provider: 'brave', apiKey: env.BRAVE_SEARCH_API_KEY };
  }
  if (env.GOOGLE_CSE_API_KEY && env.GOOGLE_CSE_CX) {
    return {
      configured: true,
      provider: 'google_cse',
      apiKey: env.GOOGLE_CSE_API_KEY,
      cx: env.GOOGLE_CSE_CX,
    };
  }
  return { configured: false, provider: null };
}

export function getWebSearchStatus(env = process.env) {
  const config = getWebSearchConfig(env);
  const configuredProviders = {
    tavily: Boolean(env.TAVILY_API_KEY),
    serper: Boolean(env.SERPER_API_KEY),
    brave: Boolean(env.BRAVE_SEARCH_API_KEY),
    google_cse: Boolean(env.GOOGLE_CSE_API_KEY && env.GOOGLE_CSE_CX),
  };

  return {
    configured: config.configured,
    provider: config.provider,
    providers: configuredProviders,
    message: config.configured
      ? `Primary live web search provider configured (${config.provider}).`
      : 'No live web search API key configured (set TAVILY_API_KEY or SERPER_API_KEY recommended).',
  };
}

async function fetchWithTimeout(
  url,
  options = {},
  fetchFn = fetch,
  timeoutMs = DEFAULT_SEARCH_TIMEOUT_MS
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function parseProviderJsonResponse(response, providerName) {
  if (!response.ok) {
    const retryAfterHeader = response.headers?.get?.('retry-after');
    const retryAfter = retryAfterHeader && /^\d+$/.test(retryAfterHeader)
      ? Number(retryAfterHeader)
      : null;

    if (response.status === 429) {
      throw new WebSearchProviderError(
        `${providerName} search rate limit exceeded (429).`,
        { statusCode: 429, rateLimited: true, retryAfterSeconds: retryAfter }
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new WebSearchProviderError(
        `${providerName} search authentication failed (${response.status}).`,
        { statusCode: response.status, authError: true }
      );
    }
    throw new WebSearchProviderError(
      `${providerName} search failed with status ${response.status}.`,
      { statusCode: response.status }
    );
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new WebSearchProviderError(
      `${providerName} returned malformed JSON payload.`,
      { statusCode: response.status || 502 }
    );
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new WebSearchProviderError(
      `${providerName} returned unexpected non-object response payload.`,
      { statusCode: response.status || 502 }
    );
  }

  return data;
}

async function searchWithTavily(query, apiKey, maxResults, fetchFn, timeoutMs) {
  const response = await fetchWithTimeout(
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: maxResults,
        search_depth: 'advanced',
        include_raw_content: false,
      }),
    },
    fetchFn,
    timeoutMs
  );

  const data = await parseProviderJsonResponse(response, 'Tavily');
  const results = Array.isArray(data.results) ? data.results : [];
  return results
    .filter((item) => item && typeof item.url === 'string' && item.url.trim())
    .map((item) => ({
      url: item.url.trim(),
      title: item.title || null,
      snippet: item.content || '',
      publication_date: normalizeIsoDateOrNull(item.published_date),
      publisher_name: extractDomain(item.url),
    }));
}

async function searchWithSerper(query, apiKey, maxResults, fetchFn, timeoutMs) {
  const response = await fetchWithTimeout(
    'https://google.serper.dev/search',
    {
      method: 'POST',
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ q: query, num: maxResults, gl: 'in' }),
    },
    fetchFn,
    timeoutMs
  );

  const data = await parseProviderJsonResponse(response, 'Serper');
  const organic = Array.isArray(data.organic) ? data.organic : [];
  return organic
    .filter((item) => item && typeof item.link === 'string' && item.link.trim())
    .map((item) => ({
      url: item.link.trim(),
      title: item.title || null,
      snippet: item.snippet || '',
      publication_date: normalizeIsoDateOrNull(item.date),
      publisher_name: extractDomain(item.link),
    }));
}

async function searchWithBrave(query, apiKey, maxResults, fetchFn, timeoutMs) {
  const params = new URLSearchParams({
    q: query,
    count: String(maxResults),
    country: 'in',
  });
  const response = await fetchWithTimeout(
    `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': apiKey,
      },
    },
    fetchFn,
    timeoutMs
  );

  const data = await parseProviderJsonResponse(response, 'Brave');
  const webResults = Array.isArray(data.web?.results) ? data.web.results : [];
  return webResults
    .filter((item) => item && typeof item.url === 'string' && item.url.trim())
    .map((item) => ({
      url: item.url.trim(),
      title: item.title || null,
      snippet: item.description || '',
      publication_date: normalizeIsoDateOrNull(item.page_age || item.age),
      publisher_name: item.meta_url?.hostname?.replace(/^www\./, '') || extractDomain(item.url),
    }));
}

async function searchWithGoogleCse(query, apiKey, cx, maxResults, fetchFn, timeoutMs) {
  const params = new URLSearchParams({
    key: apiKey,
    cx,
    q: query,
    num: String(Math.min(maxResults, 10)),
  });
  const response = await fetchWithTimeout(
    `https://www.googleapis.com/customsearch/v1?${params.toString()}`,
    { method: 'GET' },
    fetchFn,
    timeoutMs
  );

  const data = await parseProviderJsonResponse(response, 'Google CSE');
  const items = Array.isArray(data.items) ? data.items : [];
  return items
    .filter((item) => item && typeof item.link === 'string' && item.link.trim())
    .map((item) => {
      const metatags = item.pagemap?.metatags?.[0] || {};
      return {
        url: item.link.trim(),
        title: item.title || null,
        snippet: item.snippet || '',
        publication_date: normalizeIsoDateOrNull(
          metatags['article:published_time'] || metatags['og:updated_time']
        ),
        publisher_name: metatags['og:site_name'] || extractDomain(item.link),
      };
    });
}

export async function searchWeb(
  query,
  {
    maxResults = 6,
    fetchFn = fetch,
    env = process.env,
    hydratePages = true,
  } = {}
) {
  const config = getWebSearchConfig(env);
  const retrievedAt = new Date().toISOString();

  if (!config.configured) {
    return {
      configured: false,
      ok: false,
      provider: null,
      retrieved_at: retrievedAt,
      results: [],
      error:
        'No live web search API key configured (set TAVILY_API_KEY, SERPER_API_KEY, BRAVE_SEARCH_API_KEY, or GOOGLE_CSE_API_KEY + GOOGLE_CSE_CX).',
    };
  }

  if (typeof query !== 'string' || !query.trim()) {
    return {
      configured: true,
      ok: true,
      provider: config.provider,
      retrieved_at: retrievedAt,
      results: [],
      error: null,
    };
  }

  const timeoutMs = getSearchTimeoutMs(env);

  try {
    let rawResults = [];
    if (config.provider === 'tavily') {
      rawResults = await searchWithTavily(query, config.apiKey, maxResults, fetchFn, timeoutMs);
    } else if (config.provider === 'serper') {
      rawResults = await searchWithSerper(query, config.apiKey, maxResults, fetchFn, timeoutMs);
    } else if (config.provider === 'brave') {
      rawResults = await searchWithBrave(query, config.apiKey, maxResults, fetchFn, timeoutMs);
    } else if (config.provider === 'google_cse') {
      rawResults = await searchWithGoogleCse(
        query,
        config.apiKey,
        config.cx,
        maxResults,
        fetchFn,
        timeoutMs
      );
    }

    const hydrated = await hydrateSearchResults(rawResults, query, {
      hydratePages,
      retrievedAt,
      provider: config.provider,
      retrievalMethod: 'web_search',
    });

    return {
      configured: true,
      ok: true,
      provider: config.provider,
      retrieved_at: retrievedAt,
      results: hydrated,
      error: null,
    };
  } catch (error) {
    const timedOut = error?.name === 'AbortError';
    return {
      configured: true,
      ok: false,
      provider: config.provider,
      retrieved_at: retrievedAt,
      results: [],
      status_code: error?.statusCode || (timedOut ? 504 : null),
      rate_limited: Boolean(error?.rateLimited),
      auth_error: Boolean(error?.authError),
      retry_after_seconds: error?.retryAfterSeconds ?? null,
      error: timedOut
        ? `${config.provider} search timed out after ${timeoutMs}ms.`
        : error.message,
    };
  }
}

export async function fetchGoogleNewsRss(
  query,
  {
    language = 'en',
    maxResults = 4,
    fetchFn = fetch,
    hydratePages = false,
  } = {}
) {
  const retrievedAt = new Date().toISOString();
  if (typeof query !== 'string' || !query.trim()) {
    return {
      ok: true,
      provider: 'google_news_rss',
      retrieved_at: retrievedAt,
      results: [],
      error: null,
    };
  }

  const isHindi = language === 'hi';
  const params = new URLSearchParams({
    q: query.trim().slice(0, 200),
    hl: isHindi ? 'hi' : 'en-IN',
    gl: 'IN',
    ceid: isHindi ? 'IN:hi' : 'IN:en',
  });

  try {
    const response = await fetchWithTimeout(
      `https://news.google.com/rss/search?${params.toString()}`,
      {
        method: 'GET',
        headers: {
          'User-Agent': 'EvidenceLens/1.0 (+https://example.com)',
        },
      },
      fetchFn
    );

    if (!response.ok) {
      throw new Error(`RSS feed request failed with status ${response.status}`);
    }

    const xml = await response.text();
    const $ = cheerio.load(xml, { xmlMode: true });
    const rawItems = [];

    $('item')
      .slice(0, maxResults)
      .each((_idx, el) => {
        const title = $(el).find('title').text().trim() || null;
        const link = $(el).find('link').text().trim();
        const pubDateRaw = $(el).find('pubDate').text().trim();
        const sourceEl = $(el).find('source');
        const publisherName = sourceEl.text().trim() || null;
        const sourceUrlAttr = sourceEl.attr('url') || null;
        const descText = cheerio
          .load($(el).find('description').text() || '')
          .text()
          .replace(/\s+/g, ' ')
          .trim();

        let publicationDate = null;
        if (pubDateRaw) {
          const dt = new Date(pubDateRaw);
          if (!Number.isNaN(dt.getTime())) {
            publicationDate = dt.toISOString().slice(0, 10);
          }
        }

        if (link) {
          rawItems.push({
            url: link,
            title,
            snippet: descText || title || '',
            publication_date: publicationDate,
            publisher_name: publisherName || extractDomain(sourceUrlAttr || link),
            publisher_domain: sourceUrlAttr ? extractDomain(sourceUrlAttr) : null,
          });
        }
      });

    const results = await hydrateSearchResults(rawItems, query, {
      hydratePages,
      retrievedAt,
      provider: 'google_news_rss',
      retrievalMethod: 'rss_supplement',
    });

    return {
      ok: true,
      provider: 'google_news_rss',
      retrieved_at: retrievedAt,
      results,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      provider: 'google_news_rss',
      retrieved_at: retrievedAt,
      results: [],
      error:
        error.name === 'AbortError'
          ? 'RSS supplement request timed out.'
          : error.message,
    };
  }
}

async function hydrateSearchResults(
  rawItems,
  query,
  { hydratePages, retrievedAt, provider, retrievalMethod }
) {
  const seenCanonical = new Set();
  const uniqueItems = [];

  for (const item of rawItems) {
    if (!item?.url) continue;
    const canonical = canonicalizeUrl(item.url);
    if (!canonical || seenCanonical.has(canonical)) continue;
    seenCanonical.add(canonical);
    uniqueItems.push({ ...item, canonical_url: canonical });
  }

  const hydrated = await Promise.all(
    uniqueItems.map(async (item) => {
      let passage = (item.snippet || '').trim();
      let passageSource = 'search_snippet';
      let title = item.title || null;
      let publicationDate = item.publication_date || null;
      let domain = item.publisher_domain || extractDomain(item.url);
      let publisherName = item.publisher_name || domain;

      if (hydratePages) {
        try {
          const normalizedUrl = validateAndNormalizeUrl(item.url);
          await assertNotPrivateHost(normalizedUrl);
          const html = await fetchHtml(normalizedUrl);
          const meta = extractArticleMetadata(html, normalizedUrl);
          const passages = extractRelevantPassages(html, query, { maxPassages: 2 });

          if (passages.length > 0) {
            passage = passages.join('\n\n');
            passageSource = 'extracted_page';
          }
          if (meta.title) title = meta.title;
          if (meta.siteName) publisherName = meta.siteName;
          if (meta.domain) domain = meta.domain;
          if (!publicationDate && meta.publishedTime) {
            publicationDate = normalizeIsoDateOrNull(meta.publishedTime);
          }
        } catch {
          // Graceful fallback to search snippet when scraping is blocked or fails
        }
      }

      if (!passage) {
        passage = title || '';
      }

      return {
        retrieval_method: retrievalMethod,
        provider,
        url: item.url,
        canonical_url: item.canonical_url,
        domain,
        publisher_name: publisherName,
        title,
        passage,
        passage_source: passageSource,
        publication_date: publicationDate,
        retrieved_at: retrievedAt,
        fact_check_metadata: null,
      };
    })
  );

  return hydrated.filter((item) => Boolean(item.passage));
}
