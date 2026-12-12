export const SOURCE_CATEGORIES = [
  'Fact-Check Org',
  'Govt / Official Record',
  'News Reporting',
  'Primary Doc / Research',
  'Opinion / Commentary',
];

const FACT_CHECK_DOMAINS = new Set([
  'altnews.in',
  'boomlive.in',
  'factly.in',
  'vishvasnews.com',
  'newschecker.in',
  'factcrescendo.com',
  'newsmobile.in',
  'thip.media',
  'logicallyfacts.com',
  'factcheck.org',
  'politifact.com',
  'snopes.com',
  'fullfact.org',
  'afp.com',
  'factcheck.afp.com',
]);

const GOVT_OFFICIAL_DOMAINS = new Set([
  'pib.gov.in',
  'rbi.org.in',
  'sebi.gov.in',
  'eci.gov.in',
  'sci.gov.in',
  'mohfw.gov.in',
  'mha.gov.in',
  'finmin.nic.in',
  'india.gov.in',
  'uidai.gov.in',
  'isro.gov.in',
  'who.int',
  'un.org',
  'imf.org',
  'worldbank.org',
]);

const RESEARCH_PRIMARY_DOMAINS = new Set([
  'arxiv.org',
  'doi.org',
  'pubmed.ncbi.nlm.nih.gov',
  'ncbi.nlm.nih.gov',
  'nature.com',
  'sciencedirect.com',
  'thelancet.com',
  'nejm.org',
  'ssrn.com',
  'nber.org',
  'prsindia.org',
  'data.gov.in',
]);

const OPINION_DOMAINS = new Set([
  'medium.com',
  'substack.com',
  'wordpress.com',
  'blogspot.com',
  'quora.com',
  'reddit.com',
  'x.com',
  'twitter.com',
  'facebook.com',
  'instagram.com',
  'youtube.com',
]);

const NEWS_DOMAINS = new Set([
  'thehindu.com',
  'indianexpress.com',
  'hindustantimes.com',
  'timesofindia.indiatimes.com',
  'indiatimes.com',
  'ndtv.com',
  'livemint.com',
  'business-standard.com',
  'economictimes.indiatimes.com',
  'scroll.in',
  'theprint.in',
  'thewire.in',
  'deccanherald.com',
  'tribuneindia.com',
  'ptinews.com',
  'aniin.com',
  'aninews.in',
  'reuters.com',
  'apnews.com',
  'bbc.com',
  'bbc.co.uk',
  'aljazeera.com',
  'aajtak.in',
  'abplive.com',
  'bhaskar.com',
  'amarujala.com',
  'jagran.com',
  'navbharattimes.indiatimes.com',
  'thequint.com',
]);

function normalizeDomain(domain, url) {
  if (typeof domain === 'string' && domain.trim()) {
    return domain.trim().toLowerCase().replace(/^www\./, '');
  }
  if (typeof url === 'string' && url.trim()) {
    try {
      return new URL(url.trim()).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return null;
    }
  }
  return null;
}

function extractUrlPath(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    return new URL(url.trim()).pathname.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

function matchesDomainSet(domain, domainSet) {
  if (!domain) return false;
  if (domainSet.has(domain)) return true;
  for (const entry of domainSet) {
    if (domain.endsWith(`.${entry}`)) return true;
  }
  return false;
}

function isOfficialDomain(domain) {
  return (
    matchesDomainSet(domain, GOVT_OFFICIAL_DOMAINS) ||
    Boolean(
      domain &&
        (domain.endsWith('.gov.in') ||
          domain.endsWith('.nic.in') ||
          domain.endsWith('.gov') ||
          domain.endsWith('.gob.es'))
    )
  );
}

/**
 * Classifies an individual retrieved document using document-level URL path,
 * title, retrieval method, and content cues first, falling back to publisher domain.
 */
export function categorizeSource(evidenceItem) {
  const domain = normalizeDomain(evidenceItem?.domain, evidenceItem?.url);
  const urlPath = extractUrlPath(evidenceItem?.url);
  const urlLower = (evidenceItem?.url || '').toLowerCase();
  const titleLower = (evidenceItem?.title || '').toLowerCase();
  const passageLower = (evidenceItem?.passage || '').slice(0, 300).toLowerCase();
  const retrievalMethod = evidenceItem?.retrieval_method || '';
  const publisherLower = (evidenceItem?.publisher_name || '').toLowerCase();

  let category = 'News Reporting';
  let reason = 'Default news/editorial publication category.';
  let confidence = 'medium';
  let classificationBasis = 'domain_fallback';

  // 1. Document-level fact-check cues (takes precedence even inside news portals or PIB Fact Check)
  if (
    retrievalMethod === 'fact_check_api' ||
    urlPath.includes('/fact-check') ||
    urlPath.includes('/factcheck') ||
    urlPath.includes('/webqoof') ||
    urlPath.includes('/pib-fact-check') ||
    titleLower.startsWith('fact check:') ||
    titleLower.includes('fact-check:') ||
    publisherLower.includes('fact check')
  ) {
    category = 'Fact-Check Org';
    reason =
      retrievalMethod === 'fact_check_api'
        ? 'Document retrieved via ClaimReview Fact Check API.'
        : 'Document URL path, title, or vertical explicitly identifies a fact-check review.';
    confidence = 'high';
    classificationBasis = 'document_level';
  } else if (
    // 2. Document-level opinion/commentary cues (even on established news or official domains, e.g., speeches/op-eds)
    urlPath.includes('/opinion') ||
    urlPath.includes('/editorial') ||
    urlPath.includes('/op-ed') ||
    urlPath.includes('/columns') ||
    urlPath.includes('/columnists') ||
    urlPath.includes('/voices') ||
    urlPath.includes('/perspectives') ||
    urlPath.includes('/blog') ||
    urlPath.includes('/commentary') ||
    urlPath.includes('/speeches') ||
    urlPath.includes('/speech/') ||
    titleLower.startsWith('opinion:') ||
    titleLower.startsWith('editorial:') ||
    titleLower.startsWith('op-ed:') ||
    titleLower.startsWith('commentary:') ||
    titleLower.startsWith('speech:')
  ) {
    category = 'Opinion / Commentary';
    reason = 'Document path or title indicates an opinion, editorial, blog, or speech.';
    confidence = 'high';
    classificationBasis = 'document_level';
  } else if (
    // 3. Document-level research papers / working papers / statistical surveys (checked before generic official fallback)
    urlPath.includes('/working-paper') ||
    urlPath.includes('/working_paper') ||
    urlPath.includes('/research') ||
    urlPath.includes('/dataset') ||
    titleLower.includes('working paper') ||
    titleLower.includes('statistical report') ||
    passageLower.includes('doi:') ||
    matchesDomainSet(domain, RESEARCH_PRIMARY_DOMAINS) ||
    (domain && (domain.endsWith('.edu') || domain.endsWith('.ac.in')))
  ) {
    category = 'Primary Doc / Research';
    reason = 'Document URL, title, or academic/statistical repository indicates primary research or data.';
    confidence = 'high';
    classificationBasis = 'document_level';
  } else if (
    // 4. Document-level official notices / press releases / gazettes on official domains
    isOfficialDomain(domain) &&
    (urlPath.includes('/press') ||
      urlPath.includes('/notification') ||
      urlPath.includes('/circular') ||
      urlPath.includes('/gazette') ||
      urlPath.includes('/order') ||
      urlLower.endsWith('.pdf') ||
      titleLower.includes('press release') ||
      titleLower.includes('notification') ||
      titleLower.includes('circular'))
  ) {
    category = 'Govt / Official Record';
    reason = 'Document is an official press release, circular, notification, or gazette record.';
    confidence = 'high';
    classificationBasis = 'document_level';
  } else if (urlLower.endsWith('.pdf') || evidenceItem?.is_primary_record) {
    category = 'Primary Doc / Research';
    reason = 'Document format (.pdf) or primary record flag indicates primary documentation.';
    confidence = 'high';
    classificationBasis = 'document_level';
  } else if (matchesDomainSet(domain, FACT_CHECK_DOMAINS) || publisherLower.includes('factly')) {
    category = 'Fact-Check Org';
    reason = 'Domain matches a recognized fact-checking organization.';
    confidence = 'high';
    classificationBasis = 'domain_fallback';
  } else if (isOfficialDomain(domain)) {
    category = 'Govt / Official Record';
    reason = 'Domain matches an official government or intergovernmental institution.';
    confidence = 'medium';
    classificationBasis = 'domain_fallback';
  } else if (matchesDomainSet(domain, OPINION_DOMAINS)) {
    category = 'Opinion / Commentary';
    reason = 'Domain hosts personal blogs, newsletters, or social commentary.';
    confidence = 'high';
    classificationBasis = 'domain_fallback';
  } else if (matchesDomainSet(domain, NEWS_DOMAINS)) {
    category = 'News Reporting';
    reason = 'Domain matches an established news reporting outlet.';
    confidence = 'high';
    classificationBasis = 'domain_fallback';
  }

  return {
    domain,
    publisher_name: evidenceItem?.publisher_name || domain || 'Unknown Publisher',
    source_category: category,
    classification_basis: classificationBasis,
    categorization_confidence: confidence,
    category_reason: reason,
    is_infallible: false,
    is_independent_source: !evidenceItem?.is_syndicated_duplicate,
    independence_group: evidenceItem?.dedupe_group || null,
  };
}

export function categorizeEvidenceSources(evidenceItems) {
  if (!Array.isArray(evidenceItems)) return [];

  const seenDomainsInClaim = new Set();
  return evidenceItems.map((item) => {
    const info = categorizeSource(item);
    const domainDuplicate = info.domain ? seenDomainsInClaim.has(info.domain) : false;
    if (info.domain) seenDomainsInClaim.add(info.domain);

    return {
      ...item,
      source_category: info.source_category,
      classification_basis: info.classification_basis,
      categorization_confidence: info.categorization_confidence,
      category_reason: info.category_reason,
      is_infallible: false,
      is_independent_source: info.is_independent_source && !domainDuplicate,
      independence_group: info.independence_group,
    };
  });
}
