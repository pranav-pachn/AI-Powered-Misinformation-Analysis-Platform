const FACT_CHECK_TIMEOUT = 5000;

const STOPWORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'a', 'an', 'of', 'in', 'on', 'at', 'to',
  'for', 'from', 'by', 'with', 'and', 'or', 'that', 'this', 'has', 'have',
  'had', 'been', 'will', 'be', 'as', 'it', 'its', 'not', 'no', 'starting',
]);

export function tokenizeForMatch(text) {
  if (typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token));
}

export function computeClaimMatchScore(targetClaim, reviewedClaim) {
  const targetTokens = new Set(tokenizeForMatch(targetClaim));
  const reviewedTokens = new Set(tokenizeForMatch(reviewedClaim));

  if (targetTokens.size === 0 || reviewedTokens.size === 0) {
    return { match_score: 0, match_type: 'weak' };
  }

  let overlap = 0;
  for (const token of targetTokens) {
    if (reviewedTokens.has(token)) overlap += 1;
  }

  const union = new Set([...targetTokens, ...reviewedTokens]).size;
  const jaccard = union > 0 ? overlap / union : 0;
  const coverage = overlap / targetTokens.size;
  const score = Number(((jaccard + coverage) / 2).toFixed(3));

  let matchType = 'weak';
  if (score >= 0.75) matchType = 'exact';
  else if (score >= 0.35) matchType = 'approximate';

  return { match_score: score, match_type: matchType };
}

function extractDomain(urlString) {
  if (!urlString) return null;
  try {
    return new URL(urlString).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * Search Google Fact Check Tools API for matching previously fact-checked claims.
 */
export async function searchFactChecks(
  query,
  {
    languageCode = null,
    maxResults = 5,
    fetchFn = fetch,
    apiKey = process.env.GOOGLE_FACT_CHECK_API_KEY,
  } = {}
) {
  if (!apiKey) {
    return {
      configured: false,
      ok: false,
      status_code: null,
      found: false,
      claims: [],
      error: 'GOOGLE_FACT_CHECK_API_KEY is not configured.',
    };
  }

  if (typeof query !== 'string' || !query.trim()) {
    return {
      configured: true,
      ok: true,
      status_code: 200,
      found: false,
      claims: [],
      error: null,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FACT_CHECK_TIMEOUT);

  try {
    const params = new URLSearchParams({
      query: query.trim().substring(0, 255),
      pageSize: String(Math.min(Math.max(maxResults, 1), 10)),
      key: apiKey,
    });
    if (languageCode) {
      params.set('languageCode', languageCode);
    }

    const response = await fetchFn(
      `https://factchecktools.googleapis.com/v1alpha1/claims:search?${params.toString()}`,
      {
        method: 'GET',
        signal: controller.signal,
      }
    );

    if (!response.ok) {
      let detail = `Fact-check API request failed with status ${response.status}`;
      try {
        const errBody = await response.json();
        if (errBody?.error?.message) {
          detail = `${detail}: ${errBody.error.message}`;
        }
      } catch {
        // keep status message
      }
      return {
        configured: true,
        ok: false,
        status_code: response.status,
        found: false,
        claims: [],
        error: detail,
      };
    }

    const data = await response.json();
    const rawClaims = Array.isArray(data.claims) ? data.claims : [];

    if (rawClaims.length === 0) {
      return {
        configured: true,
        ok: true,
        status_code: 200,
        found: false,
        claims: [],
        error: null,
      };
    }

    const factChecks = [];
    for (const rawClaim of rawClaims.slice(0, maxResults)) {
      const reviewedClaimText = rawClaim.text || '';
      const match = computeClaimMatchScore(query, reviewedClaimText);
      const reviews = Array.isArray(rawClaim.claimReview)
        ? rawClaim.claimReview
        : [];

      for (const review of reviews.slice(0, 2)) {
        const reviewUrl = review.url || '';
        const publisherName =
          review.publisher?.name || review.reviewer?.name || 'Unknown';
        const publisherSite =
          review.publisher?.site || extractDomain(reviewUrl) || null;
        const rating = review.textualRating || review.rating || 'UNKNOWN';
        const publishedDate = review.reviewDate || review.publishDate || null;

        factChecks.push({
          reviewed_claim: reviewedClaimText,
          claimant: rawClaim.claimant || null,
          claim_date: rawClaim.claimDate || null,
          claimReview: rating,
          rating,
          reviewer: publisherName,
          publisher_name: publisherName,
          publisher_site: publisherSite,
          url: reviewUrl,
          title: review.title || null,
          publishedDate,
          languageCode: review.languageCode || null,
          match_score: match.match_score,
          match_type: match.match_type,
        });
      }
    }

    return {
      configured: true,
      ok: true,
      status_code: 200,
      found: factChecks.length > 0,
      claims: factChecks,
      error: null,
    };
  } catch (error) {
    if (error.name !== 'AbortError') {
      console.warn('Fact-check API error:', error.message);
    }
    return {
      configured: true,
      ok: false,
      status_code: null,
      found: false,
      claims: [],
      error:
        error.name === 'AbortError'
          ? 'Fact-check API request timed out.'
          : error.message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Legacy helper retained for backwards compatibility with /api/predict until Phase 5 cutover.
 */
export async function checkMultipleClaims(claims) {
  if (!Array.isArray(claims) || claims.length === 0) {
    return [];
  }

  const claimsToCheck = claims.slice(0, 5);

  try {
    const results = await Promise.allSettled(
      claimsToCheck.map(async (claim) => {
        const claimText =
          typeof claim === 'string' ? claim : claim.claim_text || claim.claim;
        if (!claimText) return null;

        const factCheck = await searchFactChecks(claimText);
        return {
          claim: claimText,
          factCheck,
        };
      })
    );

    return results
      .filter((result) => result.status === 'fulfilled' && result.value !== null)
      .map((result) => result.value);
  } catch (error) {
    console.warn('Error checking multiple claims:', error.message);
    return [];
  }
}

/**
 * Legacy helper retained for backwards compatibility until Phase 5 cutover.
 */
export function analyzeCredibility(factCheckResults) {
  if (!Array.isArray(factCheckResults) || factCheckResults.length === 0) {
    return {
      credibilityScore: 0.5,
      warning: null,
    };
  }

  let falseCount = 0;
  let misledCount = 0;
  let trueCount = 0;

  for (const result of factCheckResults) {
    if (!result.factCheck?.found) continue;

    for (const claim of result.factCheck.claims) {
      const rating = claim.claimReview?.toLowerCase() || '';

      if (rating.includes('false') || rating.includes('incorrect')) {
        falseCount++;
      } else if (rating.includes('misleading') || rating.includes('partial')) {
        misledCount++;
      } else if (rating.includes('true') || rating.includes('correct')) {
        trueCount++;
      }
    }
  }

  const totalChecked = falseCount + misledCount + trueCount;

  if (totalChecked === 0) {
    return {
      credibilityScore: 0.5,
      warning: null,
    };
  }

  const credibilityScore = (trueCount - misledCount - falseCount) / totalChecked;

  let warning = null;
  if (falseCount > 0) {
    warning = `⚠️ ALERT: ${falseCount} claim(s) fact-checked as FALSE`;
  } else if (misledCount > trueCount) {
    warning = `⚠️ WARNING: Multiple claims marked as MISLEADING`;
  }

  return {
    credibilityScore: Math.max(-1, Math.min(1, credibilityScore)),
    warning,
    stats: {
      trueCount,
      misledCount,
      falseCount,
      totalChecked,
    },
  };
}
