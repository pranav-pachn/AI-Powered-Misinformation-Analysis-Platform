import {
  extractCalendarDate,
  isValidCalendarDate,
  normalizeIsoDateOrNull,
} from './claimExtractorService.js';

const RECENCY_PHRASE_REGEX =
  /\b(today|yesterday|just now|breaking|recently|this week|last night|hours ago|kal|aaj|parso|abhi|haal hi)\b/i;

const HINDI_RECENCY_REGEX = /(?:आज|कल|परसों|अभी|ताजा|हाल ही)/;

function parseDayNumber(dateStr) {
  if (!isValidCalendarDate(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function diffCalendarDays(laterDateStr, earlierDateStr) {
  const later = parseDayNumber(laterDateStr);
  const earlier = parseDayNumber(earlierDateStr);
  if (later === null || earlier === null) return null;
  return later - earlier;
}

export function extractLatestYearFromReferencePeriod(referencePeriod) {
  if (typeof referencePeriod !== 'string' || !referencePeriod.trim()) return null;

  // Handle FY 2021-22 -> 2022, or 2020-2024 -> 2024, or single year 2021 -> 2021
  const fyMatch = referencePeriod.match(/20(\d{2})\s*[-/]\s*(\d{2,4})/);
  if (fyMatch) {
    const second = fyMatch[2].length === 2 ? Number(`20${fyMatch[2]}`) : Number(fyMatch[2]);
    if (Number.isInteger(second)) return second;
  }

  const years = referencePeriod.match(/\b(19\d{2}|20\d{2})\b/g);
  if (!years || years.length === 0) return null;
  return Math.max(...years.map(Number));
}

export function claimsRecentTiming(claim) {
  const combined = `${claim?.original_text || ''} ${claim?.normalized_english || ''}`;
  if (RECENCY_PHRASE_REGEX.test(combined) || HINDI_RECENCY_REGEX.test(combined)) {
    return true;
  }

  // If claim_date is within 30 days of input_timestamp, the claim implies recent timing
  if (claim?.claim_date && claim?.input_timestamp) {
    const inputDate = extractCalendarDate(claim.input_timestamp);
    const diff = diffCalendarDays(inputDate, claim.claim_date);
    if (diff !== null && diff >= 0 && diff <= 30) {
      return true;
    }
  }

  return false;
}

const DYNAMIC_EVENT_REGEX =
  /\b(election|votes?|counting|results?|closed|reopened|curfew|ban|discontinued|halt|suspended|strike|toll|train|flight)\b/i;

const STATISTIC_CLAIM_REGEX =
  /\b(unemployment|inflation|cpi|gdp|literacy|poverty|rate|percentage|survey|plfs|nfhs|census|index|crore|billion|lakh|per cent|%\b)/i;

export function classifyClaimTemporalScope(claim) {
  if (!claim) return 'undated_general';
  const combined = `${claim.original_text || ''} ${claim.normalized_english || ''}`;
  const hasDynamicCue = DYNAMIC_EVENT_REGEX.test(combined);
  const hasStatCue = Boolean(claim.reference_period) || STATISTIC_CLAIM_REGEX.test(combined);

  if (hasStatCue && !hasDynamicCue) {
    return 'annual_or_periodic_statistic';
  }
  if (claimsRecentTiming(claim) || hasDynamicCue) {
    return 'dynamic_point_in_time';
  }
  if (claim.event_date && claim.input_timestamp) {
    const inputDate = extractCalendarDate(claim.input_timestamp);
    const age = diffCalendarDays(inputDate, claim.event_date);
    if (age !== null && age > 180) {
      return 'historical_event';
    }
  }
  return 'undated_general';
}

function getRecencyLagThresholdDays(temporalScope) {
  if (temporalScope === 'dynamic_point_in_time') return 14;
  if (temporalScope === 'annual_or_periodic_statistic') return 365;
  if (temporalScope === 'historical_event') return null;
  return 90;
}

export function analyzeTemporalConsistency(claim, evidenceItems = []) {
  const inputDate = extractCalendarDate(claim?.input_timestamp);
  const claimDate = normalizeIsoDateOrNull(claim?.claim_date);
  const eventDate = normalizeIsoDateOrNull(claim?.event_date);
  const referencePeriod =
    typeof claim?.reference_period === 'string' && claim.reference_period.trim()
      ? claim.reference_period.trim()
      : null;

  const isFramedAsRecent = claimsRecentTiming(claim);
  const temporalScope = classifyClaimTemporalScope(claim);
  const lagThresholdDays = getRecencyLagThresholdDays(temporalScope);
  const warnings = [];
  const flags = new Set();

  // 1. Check claim_date vs event_date discrepancy using context-aware threshold
  if (claimDate && eventDate) {
    const gap = diffCalendarDays(claimDate, eventDate);
    const mismatchThreshold = lagThresholdDays ?? 30;
    if (gap !== null && gap > mismatchThreshold && (isFramedAsRecent || temporalScope !== 'historical_event')) {
      flags.add('recycled_old_event');
      warnings.push(
        `Claim references date ${claimDate}, but the underlying event occurred on ${eventDate} (${gap} days earlier within a ${temporalScope} context).`
      );
    } else if (gap !== null && gap < -7) {
      flags.add('timeline_mismatch');
      warnings.push(
        `Claim date (${claimDate}) precedes the reported event date (${eventDate}).`
      );
    }
  }

  // 2. Check stale reference_period when framed as current
  if (referencePeriod) {
    const refEndYear = extractLatestYearFromReferencePeriod(referencePeriod);
    const inputYear = Number(inputDate.slice(0, 4));
    const yearDeltaThreshold = isFramedAsRecent ? 1 : 2;
    if (refEndYear !== null && inputYear - refEndYear >= yearDeltaThreshold && isFramedAsRecent) {
      flags.add('stale_statistic');
      warnings.push(
        `Statistic covers "${referencePeriod}", which is outdated relative to ${inputDate} despite current/recent framing.`
      );
    }
  }

  // 3. Evaluate each evidence item's publication_date against claim/event dates
  const analyzedEvidence = evidenceItems.map((item) => {
    const pubDate = normalizeIsoDateOrNull(item?.publication_date);
    const itemFlags = [];
    let temporalStatus = 'consistent';

    if (!pubDate) {
      temporalStatus = 'undated_evidence';
      itemFlags.push('missing_publication_date');
    } else {
      const relevantClaimAnchor = claimDate || (isFramedAsRecent ? inputDate : null);

      if (relevantClaimAnchor && lagThresholdDays !== null) {
        const daysBeforeClaimAnchor = diffCalendarDays(relevantClaimAnchor, pubDate);

        if (
          daysBeforeClaimAnchor !== null &&
          daysBeforeClaimAnchor > lagThresholdDays &&
          isFramedAsRecent &&
          item?.stance !== 'Irrelevant'
        ) {
          if (temporalScope === 'annual_or_periodic_statistic') {
            temporalStatus = 'stale_statistic';
            itemFlags.push('published_in_older_statistical_period');
            if (!flags.has('stale_statistic')) {
              flags.add('stale_statistic');
              warnings.push(
                `Statistical source (${item.publisher_name || item.domain || 'source'}) was published on ${pubDate} (${daysBeforeClaimAnchor} days before ${relevantClaimAnchor}) while the claim presents it as current.`
              );
            }
          } else {
            temporalStatus = 'recycled_old_event';
            itemFlags.push('published_long_before_claimed_date');
            if (!flags.has('recycled_old_event')) {
              flags.add('recycled_old_event');
              warnings.push(
                `Evidence from ${item.publisher_name || item.domain || 'source'} was published on ${pubDate}, ${daysBeforeClaimAnchor} days before the claimed recent date (${relevantClaimAnchor}).`
              );
            }
          }
        }
      }

      if (eventDate) {
        const pubMinusEvent = diffCalendarDays(pubDate, eventDate);
        if (pubMinusEvent !== null && pubMinusEvent < -7 && item?.stance === 'Supports') {
          temporalStatus = 'publication_before_claimed_event';
          itemFlags.push('published_before_event_date');
          if (!flags.has('publication_before_claimed_event')) {
            flags.add('publication_before_claimed_event');
            warnings.push(
              `Source (${item.publisher_name || item.domain || 'source'}) was published on ${pubDate}, prior to the claimed event date ${eventDate}.`
            );
          }
        }
      }
    }

    return {
      ...item,
      publication_date: pubDate,
      temporal_consistency: temporalStatus,
      temporal_flags: itemFlags,
    };
  });

  // 4. Detect missing temporal anchors when no dates exist anywhere
  const hasAnyEvidenceDate = analyzedEvidence.some((e) => Boolean(e.publication_date));
  if (!claimDate && !eventDate && !referencePeriod && !hasAnyEvidenceDate) {
    flags.add('missing_temporal_info');
    warnings.push(
      'No explicit claim date, event date, reference period, or evidence publication date was available to verify timeline consistency.'
    );
  }

  let overallTemporalStatus = 'consistent';
  if (flags.has('recycled_old_event')) {
    overallTemporalStatus = 'recycled_old_event';
  } else if (flags.has('stale_statistic')) {
    overallTemporalStatus = 'stale_statistic';
  } else if (flags.has('publication_before_claimed_event')) {
    overallTemporalStatus = 'publication_before_claimed_event';
  } else if (flags.has('timeline_mismatch')) {
    overallTemporalStatus = 'timeline_mismatch';
  } else if (flags.has('missing_temporal_info')) {
    overallTemporalStatus = 'missing_temporal_info';
  }

  return {
    temporal_analysis: {
      input_date: inputDate,
      claim_date: claimDate,
      event_date: eventDate,
      reference_period: referencePeriod,
      framed_as_recent: isFramedAsRecent,
      temporal_scope: temporalScope,
      temporal_status: overallTemporalStatus,
      flags: Array.from(flags),
      warnings,
    },
    evidence: analyzedEvidence,
  };
}
