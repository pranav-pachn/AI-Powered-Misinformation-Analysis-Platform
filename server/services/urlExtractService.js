import dns from 'dns/promises';
import { URL } from 'url';
import * as cheerio from 'cheerio';

const MAX_HTML_BYTES = 4 * 1024 * 1024; // 4 MB
const MIN_TEXT_LENGTH = 200;
const FETCH_TIMEOUT_MS = 10000;

function isPrivateIp(ip) {
  if (!ip) return false;

  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (ip.startsWith('192.168.')) return true;
  if (ip.startsWith('127.')) return true;
  if (ip === '0.0.0.0') return true;

  // basic IPv6 locals
  if (ip === '::1') return true;
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true;

  return false;
}

export function validateAndNormalizeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    const error = new Error('URL is required for analysis.');
    error.statusCode = 400;
    throw error;
  }

  let urlObj;
  try {
    urlObj = new URL(rawUrl.trim());
  } catch {
    const error = new Error('Please provide a valid URL (including http/https).');
    error.statusCode = 400;
    throw error;
  }

  if (!['http:', 'https:'].includes(urlObj.protocol)) {
    const error = new Error('Only http and https URLs are supported.');
    error.statusCode = 400;
    throw error;
  }

  const hostname = urlObj.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '::1'
  ) {
    const error = new Error('Localhost URLs are not allowed.');
    error.statusCode = 400;
    throw error;
  }

  return urlObj.toString();
}

export async function assertNotPrivateHost(urlString) {
  try {
    const urlObj = new URL(urlString);
    const addresses = await dns.lookup(urlObj.hostname, { all: true });
    for (const addr of addresses) {
      if (isPrivateIp(addr.address)) {
        const error = new Error('URLs pointing to private networks are not allowed.');
        error.statusCode = 400;
        throw error;
      }
    }
  } catch (err) {
    if (err.statusCode) {
      throw err;
    }
    // If DNS lookup fails, treat as unreachable rather than internal
    const error = new Error('Unable to resolve the provided URL.');
    error.statusCode = 400;
    throw error;
  }
}

export async function fetchHtml(urlString) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(urlString, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; FakeNewsDetector/1.0; +https://example.com/bot)',
      },
    });

    if (!response.ok) {
      const error = new Error('Failed to fetch URL content.');
      error.statusCode = 400;
      throw error;
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) {
      const error = new Error('The provided URL does not appear to be an HTML page.');
      error.statusCode = 400;
      throw error;
    }

    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_HTML_BYTES) {
      const error = new Error('The provided URL content is too large to analyze.');
      error.statusCode = 400;
      throw error;
    }

    return await response.text();
  } catch (err) {
    if (err.name === 'AbortError') {
      const error = new Error('Fetching the URL took too long. Please try a different page.');
      error.statusCode = 408;
      throw error;
    }

    if (err.statusCode) {
      throw err;
    }

    const error = new Error('Unable to fetch content from the provided URL.');
    error.statusCode = 400;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function extractArticleText(html) {
  const $ = cheerio.load(html);

  $('script, style, nav, footer, header, aside, noscript').remove();

  let text = '';
  const article = $('article');

  if (article.length > 0) {
    text = article.text();
  } else {
    text = $('main').text() || $('body').text();
  }

  const normalized = text.replace(/\s+/g, ' ').trim();

  if (!normalized || normalized.length < MIN_TEXT_LENGTH) {
    const error = new Error(
      'Could not extract a meaningful article from this URL. Try pasting the text instead.',
    );
    error.statusCode = 400;
    throw error;
  }

  return normalized;
}

export function extractArticleMetadata(html, urlString) {
  const $ = cheerio.load(html);
  const title =
    $('meta[property="og:title"]').attr('content')?.trim() ||
    $('title').text().trim() ||
    null;
  const siteName =
    $('meta[property="og:site_name"]').attr('content')?.trim() || null;
  const author =
    $('meta[name="author"]').attr('content')?.trim() ||
    $('meta[property="article:author"]').attr('content')?.trim() ||
    null;
  const publishedTime =
    $('meta[property="article:published_time"]').attr('content')?.trim() ||
    $('time[datetime]').first().attr('datetime')?.trim() ||
    null;

  let domain = null;
  try {
    domain = new URL(urlString).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    domain = null;
  }

  return {
    title: title ? title.slice(0, 500) : null,
    siteName: siteName ? siteName.slice(0, 255) : null,
    author,
    publishedTime,
    domain,
  };
}

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
]);

export function canonicalizeUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '';
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = '';
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

export function extractRelevantPassages(html, queryText, { maxPassages = 3 } = {}) {
  if (typeof html !== 'string' || !html.trim()) return [];
  const $ = cheerio.load(html);
  $('script, style, nav, footer, header, aside, noscript').remove();

  const root = $('article').length > 0 ? $('article') : $('main').length > 0 ? $('main') : $('body');
  const rawParagraphs = [];

  root.find('p, li, blockquote').each((_idx, el) => {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (text.length >= 60 && text.length <= 1500) {
      rawParagraphs.push(text);
    }
  });

  if (rawParagraphs.length === 0) {
    const fallback = root.text().replace(/\s+/g, ' ').trim();
    if (fallback.length >= 60) {
      rawParagraphs.push(fallback.slice(0, 1200));
    }
  }

  const queryTokens = new Set(
    String(queryText || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 2)
  );

  const scored = rawParagraphs.map((paragraph, index) => {
    const lower = paragraph.toLowerCase();
    let hits = 0;
    for (const token of queryTokens) {
      if (lower.includes(token)) hits += 1;
    }
    const score = queryTokens.size > 0 ? hits / queryTokens.size : 0;
    return { paragraph, index, score };
  });

  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, maxPassages)
    .map((item) => item.paragraph);
}

