export type EvidenceOutcome =
  | 'Evidence supports the claim'
  | 'Evidence contradicts the claim'
  | 'Conflicting evidence'
  | 'Insufficient evidence';

export type SupportedLanguage = 'en' | 'hi' | 'hinglish';

export type SourceCategory =
  | 'Fact-Check Org'
  | 'Govt / Official Record'
  | 'News Reporting'
  | 'Primary Doc / Research'
  | 'Opinion / Commentary';

export interface User {
  id: number | string;
  userId?: number | string;
  username: string;
  email: string;
}

export interface AuthResponse {
  message: string;
  token: string;
  user: User;
}

export interface ExtractedClaim {
  claim_id: string;
  original_text: string;
  normalized_english: string;
  language: SupportedLanguage;
  entities: string[];
  input_timestamp: string;
  claim_date: string | null;
  event_date: string | null;
  reference_period: string | null;
  location: string | null;
  is_verifiable: boolean;
  non_verifiable_reason: string | null;
}

export interface ArticleMetadata {
  title?: string | null;
  siteName?: string | null;
  author?: string | null;
  publishedTime?: string | null;
  domain?: string | null;
}

export interface ExtractClaimsResponse {
  input_type: 'text' | 'url';
  source_url: string | null;
  article_metadata: ArticleMetadata | null;
  extracted_text?: string;
  extraction: {
    input_language: SupportedLanguage;
    has_verifiable_claims: boolean;
    claims: ExtractedClaim[];
  };
}

export interface OcrResponse {
  extracted_text: string;
  detected_language: SupportedLanguage;
  has_text: boolean;
  requires_user_confirmation: boolean;
}

export interface PassageEvidenceRef {
  evidence_id: string;
  publisher_name: string;
  source_category: SourceCategory | string | null;
  url: string | null;
  publication_date: string | null;
  directness: 'direct' | 'indirect' | 'none' | string;
  is_independent_source: boolean;
  passage: string;
  rationale: string | null;
  retrieval_method?: string | null;
  temporal_consistency?: string | null;
  rating?: string | null;
}

export interface FactCheckMatch {
  evidence_id: string;
  publisher_name: string;
  url: string | null;
  rating: string | null;
  reviewed_claim: string | null;
  match_type: 'exact' | 'approximate' | 'weak' | string;
  match_score: number | null;
  publication_date: string | null;
}

export interface SufficiencySignals {
  total_retrieved?: number;
  supporting_independent_groups: number;
  contradicting_independent_groups: number;
  has_direct_primary_support: boolean;
  has_direct_primary_contradiction: boolean;
  has_exact_fact_check_contradiction: boolean;
  has_factual_conflict: boolean;
  temporal_status: string;
}

export interface VerifiedClaimReport {
  claim_id: string;
  original_claim: string;
  normalized_claim: string;
  language: SupportedLanguage | string;
  is_verifiable: boolean;
  non_verifiable_reason?: string | null;
  claim_date?: string | null;
  event_date?: string | null;
  reference_period?: string | null;
  location?: string | null;
  entities?: string[];
  evidence_outcome: EvidenceOutcome | string;
  evidence_sufficiency: 'high' | 'moderate' | 'low' | 'insufficient' | 'conflicting' | string;
  previously_fact_checked: boolean;
  fact_check_matches: FactCheckMatch[];
  supporting_passages: PassageEvidenceRef[];
  contradicting_passages: PassageEvidenceRef[];
  contextual_passages: PassageEvidenceRef[];
  temporal_warnings: string[];
  temporal_status: string;
  conflict_type?: string;
  conflict_explanation: string | null;
  abstention_reason: string | null;
  sufficiency_signals: SufficiencySignals | null;
  limitations: string[];
}

export interface VerificationReport {
  analysis_id?: number;
  news_id?: number;
  id?: number;
  input_type?: string;
  input_timestamp?: string;
  input_language: SupportedLanguage | string;
  source_url?: string | null;
  article_metadata?: ArticleMetadata | null;
  overall_outcome: EvidenceOutcome | string;
  previously_fact_checked: boolean;
  abstention_reason: string | null;
  temporal_warnings: string[];
  limitations: string[];
  claims: VerifiedClaimReport[];
  created_at?: string;
}

export interface HistoryItem {
  id: number;
  text: string;
  content: string;
  title?: string | null;
  source_url?: string | null;
  source_domain?: string | null;
  source_category?: string | null;
  evidence_outcome: EvidenceOutcome | string;
  previously_fact_checked: boolean;
  abstention_reason?: string | null;
  input_type?: string;
  input_language?: string;
  claims_count?: number;
  created_at: string;
  timestamp?: string;
}

export interface ArticleDetails extends VerificationReport {
  id: number;
  title: string | null;
  content: string;
  text: string;
  source?: {
    domain: string;
    publisher_name: string | null;
    source_category: string | null;
  } | null;
}

export interface DailyTrendPoint {
  date: string;
  count: number;
}

export interface AnalyticsData {
  total_analyses: number;
  total_claims: number;
  outcome_counts: {
    supports: number;
    contradicts: number;
    conflicting: number;
    insufficient: number;
  };
  previously_fact_checked_count: number;
  temporal_mismatch_count: number;
  retrieval_stats: {
    by_method: Record<string, number>;
    by_source_category: Record<string, number>;
  };
  daily_trend: DailyTrendPoint[];
}

export interface SourceRecentArticle {
  analysis_id: number;
  title: string | null;
  source_url: string | null;
  evidence_outcome: EvidenceOutcome | string;
  previously_fact_checked: boolean;
  created_at: string;
}

export interface SourceSummaryItem {
  id: number;
  domain: string;
  publisher_name: string;
  source_category: SourceCategory | string;
  total_articles: number;
  outcome_breakdown: {
    supports: number;
    contradicts: number;
    conflicting: number;
    insufficient: number;
  };
  last_analyzed_at: string;
  recent_articles: SourceRecentArticle[];
}

export interface ComparedSourceItem {
  url: string;
  domain: string | null;
  title?: string | null;
  publisher_name?: string | null;
  source_category?: SourceCategory | string;
  publication_date?: string | null;
  overall_outcome?: EvidenceOutcome | string;
  previously_fact_checked?: boolean;
  abstention_reason?: string | null;
  temporal_warnings?: string[];
  limitations?: string[];
  claims?: VerifiedClaimReport[];
  word_count?: number;
  error?: string;
}

export interface SourceComparisonResult {
  sources: ComparedSourceItem[];
  comparison: {
    total_compared: number;
    consensus_outcome: EvidenceOutcome | string;
    outcome_counts: {
      supports: number;
      contradicts: number;
      conflicting: number;
      insufficient: number;
    };
    source_category_breakdown: Record<string, number>;
    total_claims_extracted: number;
    temporal_warnings_count: number;
    sources_overview: Array<{
      domain: string | null;
      url: string;
      publisher_name?: string | null;
      source_category?: string;
      overall_outcome?: string;
      previously_fact_checked?: boolean;
      claims_count: number;
    }>;
  };
}
