import { canonicalizeUrl } from './urlExtractService.js';
import { tokenizeForMatch } from './factCheckService.js';

function extractDomain(urlString) {
  if (!urlString) return null;
  try {
    return new URL(urlString).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export async function indexEvidenceDocuments(prismaClient, evidenceItems = []) {
  if (!prismaClient?.evidenceDocument || !Array.isArray(evidenceItems) || evidenceItems.length === 0) {
    return new Map();
  }

  const docIdByEvidenceKey = new Map();

  for (const item of evidenceItems) {
    const canonical = item.canonical_url || canonicalizeUrl(item.url || '');
    if (!canonical || !item.passage) continue;

    try {
      const doc = await prismaClient.evidenceDocument.upsert({
        where: { canonicalUrl: canonical },
        update: {
          title: item.title || undefined,
          passage: item.passage,
          sourceCategory: item.source_category || undefined,
          publicationDate: item.publication_date || undefined,
          lastRetrievedAt: new Date(),
          metadata: {
            provider: item.provider || null,
            passageSource: item.passage_source || null,
            factCheckMetadata: item.fact_check_metadata || null,
          },
        },
        create: {
          canonicalUrl: canonical,
          url: item.url || canonical,
          domain: item.domain || extractDomain(canonical),
          publisherName: item.publisher_name || null,
          sourceCategory: item.source_category || null,
          title: item.title || null,
          passage: item.passage,
          publicationDate: item.publication_date || null,
          retrievalMethod: item.retrieval_method || 'web_search',
          metadata: {
            provider: item.provider || null,
            passageSource: item.passage_source || null,
            factCheckMetadata: item.fact_check_metadata || null,
          },
        },
      });

      if (item.evidence_id) {
        docIdByEvidenceKey.set(item.evidence_id, doc.id);
      }
    } catch (err) {
      console.warn('Failed to index evidence document:', err.message);
    }
  }

  return docIdByEvidenceKey;
}

export async function searchHistoricalEvidence(
  claim,
  { maxResults = 5, prismaClient = null } = {}
) {
  const retrievedAt = new Date().toISOString();
  const claimText =
    typeof claim === 'string'
      ? claim
      : claim?.normalized_english || claim?.original_text || '';

  const tokens = tokenizeForMatch(claimText).slice(0, 6);
  if (tokens.length === 0) {
    return {
      ok: true,
      provider: 'postgres_index',
      retrieved_at: retrievedAt,
      results: [],
      error: null,
    };
  }

  let prisma = prismaClient;
  if (!prisma) {
    try {
      const { getPrisma } = await import('../config/db.js');
      prisma = getPrisma();
    } catch (error) {
      return {
        ok: false,
        provider: 'postgres_index',
        retrieved_at: retrievedAt,
        results: [],
        error: error.message,
      };
    }
  }

  try {
    const items = [];
    const seenUrls = new Set();
    const targetTokenSet = new Set(tokens);

    // 1. Query persistent EvidenceDocument index if available
    if (prisma.evidenceDocument) {
      const docConditions = tokens.map((token) => ({
        passage: { contains: token, mode: 'insensitive' },
      }));

      const matchedDocs = await prisma.evidenceDocument.findMany({
        where: { OR: docConditions },
        orderBy: { lastRetrievedAt: 'desc' },
        take: 10,
      });

      for (const doc of matchedDocs) {
        const docTokens = new Set(tokenizeForMatch(`${doc.title || ''} ${doc.passage}`));
        let overlap = 0;
        for (const token of targetTokenSet) {
          if (docTokens.has(token)) overlap += 1;
        }
        const similarity = overlap / targetTokenSet.size;
        if (similarity < 0.4) continue;

        const canonical = doc.canonicalUrl || canonicalizeUrl(doc.url || '');
        const dedupeKey = canonical || `doc:${doc.id}`;
        if (seenUrls.has(dedupeKey)) continue;
        seenUrls.add(dedupeKey);

        items.push({
          retrieval_method: 'historical_index',
          provider: 'postgres_index',
          url: doc.url || canonical || null,
          canonical_url: canonical || null,
          domain: doc.domain || extractDomain(doc.url),
          publisher_name: doc.publisherName || doc.domain || 'Unknown',
          title: doc.title || null,
          passage: doc.passage,
          passage_source: 'historical_record',
          publication_date: doc.publicationDate || null,
          retrieved_at: retrievedAt,
          fact_check_metadata: doc.metadata?.factCheckMetadata || null,
          historical_provenance: {
            evidence_document_id: doc.id,
          },
        });

        if (items.length >= maxResults) break;
      }
    }

    // 2. Also search historical Claim + Evidence entries (for backwards compatibility)
    if (items.length < maxResults && prisma.claim) {
      const orConditions = tokens.map((token) => ({
        claimText: { contains: token, mode: 'insensitive' },
      }));

      const matchedClaims = await prisma.claim.findMany({
        where: { OR: orConditions },
        include: {
          evidence: {
            orderBy: { createdAt: 'desc' },
            take: 3,
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      });

      for (const storedClaim of matchedClaims) {
        const storedTokens = new Set(
          tokenizeForMatch(storedClaim.normalizedEnglish || storedClaim.claimText)
        );
        let overlap = 0;
        for (const token of targetTokenSet) {
          if (storedTokens.has(token)) overlap += 1;
        }

        const similarity = overlap / targetTokenSet.size;
        if (similarity < 0.4) continue;

        for (const ev of storedClaim.evidence || []) {
          const canonical = canonicalizeUrl(ev.sourceUrl || '');
          const dedupeKey = canonical || `${ev.sourceName}:${storedClaim.id}`;
          if (seenUrls.has(dedupeKey)) continue;
          seenUrls.add(dedupeKey);

          const passage =
            ev.passage ||
            ev.metadata?.passage ||
            storedClaim.explanation ||
            storedClaim.claimText;

          items.push({
            retrieval_method: 'historical_index',
            provider: 'postgres_index',
            url: ev.sourceUrl || null,
            canonical_url: canonical || null,
            domain: extractDomain(ev.sourceUrl) || null,
            publisher_name: ev.sourceName,
            title: ev.title || storedClaim.claimText,
            passage,
            passage_source: 'historical_record',
            publication_date: ev.publishedAt
              ? new Date(ev.publishedAt).toISOString().slice(0, 10)
              : null,
            retrieved_at: retrievedAt,
            fact_check_metadata: ev.rating
              ? {
                  reviewed_claim: storedClaim.claimText,
                  claimant: null,
                  rating: ev.rating,
                  match_score: Number(similarity.toFixed(3)),
                  match_type: similarity >= 0.75 ? 'exact' : 'approximate',
                }
              : null,
            historical_provenance: {
              stored_claim_id: storedClaim.id,
              stored_evidence_id: ev.id,
              stored_stance: ev.stance,
            },
          });

          if (items.length >= maxResults) break;
        }

        if (items.length >= maxResults) break;
      }
    }

    return {
      ok: true,
      provider: 'postgres_index',
      retrieved_at: retrievedAt,
      results: items,
      error: null,
    };
  } catch (error) {
    return {
      ok: false,
      provider: 'postgres_index',
      retrieved_at: retrievedAt,
      results: [],
      error: error.message,
    };
  }
}
