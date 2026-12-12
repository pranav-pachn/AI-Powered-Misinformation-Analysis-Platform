import test from 'node:test';
import assert from 'node:assert/strict';

import {
  searchFactChecks,
  computeClaimMatchScore,
} from '../services/factCheckService.js';
import {
  canonicalizeUrl,
  extractRelevantPassages,
} from '../services/urlExtractService.js';
import {
  searchWeb,
  fetchGoogleNewsRss,
  getWebSearchConfig,
  getWebSearchStatus,
} from '../services/webSearchService.js';
import { searchHistoricalEvidence } from '../services/evidenceIndexService.js';
import {
  retrieveEvidenceForClaim,
  deduplicateAndGroupEvidence,
} from '../services/evidenceRetrievalService.js';

test('computeClaimMatchScore distinguishes exact, approximate, and weak matches', () => {
  const exact = computeClaimMatchScore(
    'The RBI discontinued 500 rupee notes starting yesterday',
    'RBI discontinued 500 rupee notes yesterday'
  );
  assert.equal(exact.match_type, 'exact');

  const approx = computeClaimMatchScore(
    'RBI discontinued 500 rupee notes in December 2026',
    'RBI clarified rumors on 500 rupee currency notes in circulation'
  );
  assert.equal(approx.match_type, 'approximate');

  const weak = computeClaimMatchScore(
    'RBI discontinued 500 rupee notes',
    'Heavy monsoon rainfall disrupted Mumbai suburban trains'
  );
  assert.equal(weak.match_type, 'weak');
});

test('searchFactChecks handles unconfigured key, 403 permission error, and preserves ClaimReview metadata', async () => {
  const unconfigured = await searchFactChecks('test claim', { apiKey: '' });
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.found, false);

  const denied = await searchFactChecks('test claim', {
    apiKey: 'fake_key',
    fetchFn: async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'Permission denied on the service.' } }),
    }),
  });
  assert.equal(denied.configured, true);
  assert.equal(denied.ok, false);
  assert.equal(denied.status_code, 403);
  assert.match(denied.error, /403/);

  const success = await searchFactChecks('RBI discontinued 500 rupee notes', {
    apiKey: 'fake_key',
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        claims: [
          {
            text: 'RBI discontinued 500 rupee notes',
            claimant: 'Social media users',
            claimDate: '2026-12-09T00:00:00Z',
            claimReview: [
              {
                publisher: { name: 'Alt News', site: 'altnews.in' },
                url: 'https://www.altnews.in/rbi-500-rumor',
                title: 'Viral claim about RBI 500 rupee notes is false',
                textualRating: 'False',
                publishDate: '2026-12-09',
                languageCode: 'en',
              },
            ],
          },
        ],
      }),
    }),
  });

  assert.equal(success.ok, true);
  assert.equal(success.found, true);
  assert.equal(success.claims[0].publisher_name, 'Alt News');
  assert.equal(success.claims[0].publisher_site, 'altnews.in');
  assert.equal(success.claims[0].claimant, 'Social media users');
  assert.equal(success.claims[0].rating, 'False');
  assert.equal(success.claims[0].match_type, 'exact');
});

test('canonicalizeUrl strips tracking parameters and trailing slashes', () => {
  const clean = canonicalizeUrl(
    'https://www.TheHindu.com/news/national/?utm_source=twitter&fbclid=123#section'
  );
  assert.equal(clean, 'https://thehindu.com/news/national');
});

test('extractRelevantPassages scores and returns verbatim article paragraphs', () => {
  const html = `
    <html><body><article>
      <p>Weather forecasts predict mild temperatures across coastal regions this weekend.</p>
      <p>The Reserve Bank of India clarified on Thursday that ₹500 denomination banknotes remain legal tender across the country.</p>
      <p>Sports updates: the domestic cricket tournament schedule was announced yesterday.</p>
    </article></body></html>
  `;
  const passages = extractRelevantPassages(
    html,
    'RBI ₹500 banknotes legal tender',
    { maxPassages: 1 }
  );
  assert.equal(passages.length, 1);
  assert.match(passages[0], /Reserve Bank of India clarified/);
});

test('searchWeb reports unconfigured explicitly when no search API key is set and parses Tavily results', async () => {
  assert.deepEqual(getWebSearchConfig({}), { configured: false, provider: null });

  const unconfigured = await searchWeb('RBI 500 note', { env: {} });
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.results.length, 0);

  const tavily = await searchWeb('RBI 500 note', {
    env: { TAVILY_API_KEY: 'test_tavily' },
    hydratePages: false,
    fetchFn: async () => ({
      ok: true,
      json: async () => ({
        results: [
          {
            url: 'https://www.rbi.org.in/press-release?utm_source=web',
            title: 'RBI Press Release on Banknotes',
            content: 'The RBI confirmed ₹500 notes remain legal tender.',
            published_date: '2026-12-09',
          },
        ],
      }),
    }),
  });

  assert.equal(tavily.configured, true);
  assert.equal(tavily.ok, true);
  assert.equal(tavily.provider, 'tavily');
  assert.equal(tavily.results.length, 1);
  assert.equal(tavily.results[0].canonical_url, 'https://rbi.org.in/press-release');
  assert.equal(tavily.results[0].passage_source, 'search_snippet');
});

test('fetchGoogleNewsRss parses RSS XML and labels items as rss_supplement', async () => {
  const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>RBI clarifies 500 rupee notes remain valid</title>
        <link>https://news.example.in/rbi-500-valid</link>
        <pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate>
        <description>Official clarification issued by RBI spokesperson.</description>
        <source url="https://news.example.in">Example India</source>
      </item>
    </channel></rss>`;

  const rss = await fetchGoogleNewsRss('RBI 500 rupee notes', {
    hydratePages: false,
    fetchFn: async () => ({
      ok: true,
      text: async () => sampleRss,
    }),
  });

  assert.equal(rss.ok, true);
  assert.equal(rss.results.length, 1);
  assert.equal(rss.results[0].retrieval_method, 'rss_supplement');
  assert.equal(rss.results[0].publisher_name, 'Example India');
  assert.equal(rss.results[0].publication_date, '2026-12-09');
});

test('searchHistoricalEvidence retrieves stored PostgreSQL evidence with provenance', async () => {
  const mockPrisma = {
    claim: {
      findMany: async () => [
        {
          id: 42,
          claimText: 'RBI discontinued ₹500 currency notes in India',
          explanation: 'PIB Fact Check confirmed this claim is false.',
          evidence: [
            {
              id: 99,
              sourceName: 'PIB Fact Check',
              sourceUrl: 'https://pib.gov.in/factcheck/500',
              rating: 'Fake',
              stance: 'contradicting',
              publishedAt: new Date('2026-12-09T00:00:00Z'),
              metadata: { passage: 'No such discontinuation order was issued by RBI.' },
            },
          ],
        },
      ],
    },
  };

  const res = await searchHistoricalEvidence(
    { normalized_english: 'RBI discontinued ₹500 currency notes' },
    { prismaClient: mockPrisma }
  );

  assert.equal(res.ok, true);
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].retrieval_method, 'historical_index');
  assert.equal(res.results[0].historical_provenance.stored_claim_id, 42);
  assert.equal(res.results[0].publication_date, '2026-12-09');
});

test('deduplicateAndGroupEvidence deduplicates canonical URLs and flags syndicated duplicates', () => {
  const grouped = deduplicateAndGroupEvidence([
    {
      retrieval_method: 'web_search',
      provider: 'tavily',
      url: 'https://outlet1.in/story?utm_source=x',
      canonical_url: 'https://outlet1.in/story',
      publisher_name: 'Outlet 1',
      title: 'RBI denies viral rumor about 500 rupee note discontinuation',
      passage: 'The Reserve Bank of India denied viral social media rumors claiming 500 rupee notes were discontinued.',
    },
    {
      retrieval_method: 'rss_supplement',
      provider: 'google_news_rss',
      url: 'https://outlet1.in/story',
      canonical_url: 'https://outlet1.in/story',
      publisher_name: 'Outlet 1',
      title: 'RBI denies viral rumor about 500 rupee note discontinuation',
      passage: 'Duplicate canonical URL entry.',
    },
    {
      retrieval_method: 'web_search',
      provider: 'tavily',
      url: 'https://outlet2.in/wire-copy',
      canonical_url: 'https://outlet2.in/wire-copy',
      publisher_name: 'Outlet 2',
      title: 'RBI denies viral rumor about 500 rupee note discontinuation',
      passage: 'The Reserve Bank of India denied viral social media rumors claiming 500 rupee notes were discontinued.',
    },
  ]);

  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].is_syndicated_duplicate, false);
  assert.equal(grouped[1].is_syndicated_duplicate, true);
  assert.equal(grouped[0].dedupe_group, grouped[1].dedupe_group);
});

test('retrieveEvidenceForClaim combines hybrid sources and surfaces API warnings cleanly', async () => {
  const result = await retrieveEvidenceForClaim(
    {
      claim_id: 'c_01',
      original_text: 'Kal se RBI ne ₹500 ke notes band kar diye hain',
      normalized_english: 'The RBI discontinued ₹500 currency notes starting yesterday.',
      language: 'hinglish',
    },
    {
      factCheckFn: async () => ({
        configured: true,
        ok: false,
        status_code: 403,
        found: false,
        claims: [],
        error: 'Fact-check API request failed with status 403',
      }),
      webSearchFn: async () => ({
        configured: true,
        ok: true,
        provider: 'tavily',
        results: [
          {
            retrieval_method: 'web_search',
            provider: 'tavily',
            url: 'https://rbi.org.in/clarification',
            canonical_url: 'https://rbi.org.in/clarification',
            domain: 'rbi.org.in',
            publisher_name: 'Reserve Bank of India',
            title: 'Clarification on ₹500 banknotes',
            passage: '₹500 notes continue to be legal tender.',
            passage_source: 'extracted_page',
            publication_date: '2026-12-09',
            retrieved_at: '2026-12-10T12:00:00Z',
            fact_check_metadata: null,
          },
        ],
      }),
      rssFn: async () => ({ ok: true, results: [] }),
      historicalFn: async () => ({ ok: true, results: [] }),
    }
  );

  assert.equal(result.claim_id, 'c_01');
  assert.equal(result.evidence.length, 1);
  assert.equal(result.retrieval_summary.total_unique, 1);
  assert.equal(result.retrieval_summary.independent_groups, 1);
  assert.equal(result.retrieval_summary.warnings.length, 1);
  assert.match(result.retrieval_summary.warnings[0], /403/);
});

test('getWebSearchStatus and searchWeb handle 429 rate limits, 401 auth errors, timeouts, malformed JSON, and canonical dedupe', async () => {
  const unconfiguredStatus = getWebSearchStatus({});
  assert.equal(unconfiguredStatus.configured, false);
  assert.equal(unconfiguredStatus.provider, null);

  const configuredStatus = getWebSearchStatus({ SERPER_API_KEY: 'serper_secret' });
  assert.equal(configuredStatus.configured, true);
  assert.equal(configuredStatus.provider, 'serper');
  assert.equal(configuredStatus.providers.serper, true);

  const rateLimited = await searchWeb('RBI repo rate', {
    env: { TAVILY_API_KEY: 'key' },
    fetchFn: async () => ({
      ok: false,
      status: 429,
      headers: { get: (h) => (h.toLowerCase() === 'retry-after' ? '30' : null) },
    }),
  });
  assert.equal(rateLimited.ok, false);
  assert.equal(rateLimited.status_code, 429);
  assert.equal(rateLimited.rate_limited, true);
  assert.equal(rateLimited.retry_after_seconds, 30);

  const authFailed = await searchWeb('RBI repo rate', {
    env: { SERPER_API_KEY: 'bad' },
    fetchFn: async () => ({ ok: false, status: 401 }),
  });
  assert.equal(authFailed.ok, false);
  assert.equal(authFailed.auth_error, true);
  assert.equal(authFailed.status_code, 401);

  const timedOut = await searchWeb('RBI repo rate', {
    env: { TAVILY_API_KEY: 'key', SEARCH_TIMEOUT_MS: '1200' },
    fetchFn: async () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    },
  });
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.status_code, 504);
  assert.match(timedOut.error, /timed out after 1200ms/i);

  const malformed = await searchWeb('RBI repo rate', {
    env: { TAVILY_API_KEY: 'key' },
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    }),
  });
  assert.equal(malformed.ok, false);
  assert.match(malformed.error, /malformed json/i);

  const serperDeduped = await searchWeb('RBI repo rate', {
    env: { SERPER_API_KEY: 'key' },
    hydratePages: false,
    fetchFn: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        organic: [
          {
            link: 'https://www.rbi.org.in/press?utm_source=a',
            title: 'RBI Release',
            snippet: 'Official press release.',
            date: '2026-12-09',
          },
          {
            link: 'https://rbi.org.in/press/?fbclid=b',
            title: 'RBI Release Duplicate',
            snippet: 'Duplicate URL.',
            date: '2026-12-09',
          },
        ],
      }),
    }),
  });
  assert.equal(serperDeduped.ok, true);
  assert.equal(serperDeduped.provider, 'serper');
  assert.equal(serperDeduped.results.length, 1);
});
