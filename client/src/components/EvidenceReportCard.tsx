import { useState } from 'react';
import {
  BiCheckCircle,
  BiXCircle,
  BiError,
  BiHelpCircle,
  BiLinkExternal,
  BiChevronDown,
  BiChevronUp,
  BiTimeFive,
  BiShieldQuarter,
  BiInfoCircle,
} from 'react-icons/bi';
import type {
  PassageEvidenceRef,
  VerificationReport,
  VerifiedClaimReport,
} from '../types';

function getOutcomePresentation(outcome: string) {
  switch (outcome) {
    case 'Evidence supports the claim':
      return {
        badgeClass: 'bg-accent/15 text-green-300 border-accent/40',
        cardBorder: 'border-accent/30',
        Icon: BiCheckCircle,
        summary: 'Independent or authoritative evidence entails this claim within its stated timeframe.',
      };
    case 'Evidence contradicts the claim':
      return {
        badgeClass: 'bg-danger/15 text-red-300 border-danger/40',
        cardBorder: 'border-danger/30',
        Icon: BiXCircle,
        summary: 'Retrieved evidence directly refutes the core assertion of this claim.',
      };
    case 'Conflicting evidence':
      return {
        badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
        cardBorder: 'border-amber-500/30',
        Icon: BiError,
        summary: 'Independent sources disagree directly on this claim; inspect the conflicting passages below.',
      };
    default:
      return {
        badgeClass: 'bg-slate-700/60 text-slate-200 border-slate-500/40',
        cardBorder: 'border-white/15',
        Icon: BiHelpCircle,
        summary: 'EvidenceLens abstained because available evidence is insufficient to establish or refute this claim.',
      };
  }
}

function PassageSection({
  title,
  accentClass,
  passages,
}: {
  title: string;
  accentClass: string;
  passages: PassageEvidenceRef[];
}) {
  if (!passages || passages.length === 0) return null;

  return (
    <div className="space-y-3">
      <h5 className={`text-xs font-semibold uppercase tracking-wider ${accentClass}`}>
        {title} ({passages.length})
      </h5>
      <div className="space-y-2.5">
        {passages.map((item) => (
          <div
            key={item.evidence_id}
            className="p-4 rounded-xl bg-black/30 border border-white/10 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-white">
                  {item.publisher_name}
                </span>
                {item.source_category && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-primary/15 text-indigo-300 border border-primary/25">
                    {item.source_category}
                  </span>
                )}
                <span className="text-[10px] px-2 py-0.5 rounded bg-white/5 text-text/60">
                  {item.directness}
                </span>
                {!item.is_independent_source && (
                  <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-300">
                    Syndicated / Duplicate
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3 text-[11px] text-text/50">
                {item.publication_date && <span>Published: {item.publication_date}</span>}
                {item.url && (
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-primary hover:text-indigo-300 font-medium"
                  >
                    Source <BiLinkExternal />
                  </a>
                )}
              </div>
            </div>

            <p className="text-xs text-text/85 leading-relaxed">"{item.passage}"</p>

            {item.rationale && (
              <p className="text-[11px] text-text/55 italic">{item.rationale}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ClaimCard({ claim }: { claim: VerifiedClaimReport }) {
  const [expanded, setExpanded] = useState(true);
  const presentation = getOutcomePresentation(claim.evidence_outcome);
  const Icon = presentation.Icon;

  return (
    <div className={`rounded-2xl border ${presentation.cardBorder} bg-black/20 overflow-hidden`}>
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full p-5 flex items-start justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors"
      >
        <div className="space-y-2 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-mono font-bold text-primary">
              {claim.claim_id}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold ${presentation.badgeClass}`}
            >
              <Icon />
              {claim.evidence_outcome}
            </span>
            {claim.previously_fact_checked && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-[11px] font-medium">
                Previously fact-checked
              </span>
            )}
            <span className="text-[11px] px-2 py-0.5 rounded bg-white/5 text-text/60">
              Sufficiency: {claim.evidence_sufficiency}
            </span>
          </div>

          <p className="text-sm font-medium text-white leading-relaxed">
            {claim.normalized_claim}
          </p>
          {claim.original_claim !== claim.normalized_claim && (
            <p className="text-xs text-text/50">Original: "{claim.original_claim}"</p>
          )}
        </div>

        <span className="text-xl text-text/50 mt-1">
          {expanded ? <BiChevronUp /> : <BiChevronDown />}
        </span>
      </button>

      {expanded && (
        <div className="px-5 pb-5 pt-2 border-t border-white/5 space-y-5">
          {/* Temporal & Conflict Warnings */}
          {claim.temporal_warnings && claim.temporal_warnings.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-1">
              <p className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
                <BiTimeFive /> Temporal Consistency Notice ({claim.temporal_status})
              </p>
              {claim.temporal_warnings.map((w, i) => (
                <p key={i} className="text-xs text-amber-100/85">
                  {w}
                </p>
              ))}
            </div>
          )}

          {claim.conflict_explanation && (
            <div className="p-3.5 rounded-xl bg-white/5 border border-white/10 space-y-1">
              <p className="text-xs font-semibold text-white">Conflict & Context Analysis</p>
              <p className="text-xs text-text/80">{claim.conflict_explanation}</p>
            </div>
          )}

          {claim.abstention_reason && (
            <div className="p-3.5 rounded-xl bg-slate-800/70 border border-slate-600/40 space-y-1">
              <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <BiInfoCircle /> Abstention Reason
              </p>
              <p className="text-xs text-slate-300">{claim.abstention_reason}</p>
            </div>
          )}

          {/* Fact-check Matches Metadata */}
          {claim.fact_check_matches && claim.fact_check_matches.length > 0 && (
            <div className="space-y-2">
              <h5 className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                Prior Fact-Check Matches ({claim.fact_check_matches.length})
              </h5>
              <div className="space-y-2">
                {claim.fact_check_matches.map((fc, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-400/25 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-white">{fc.publisher_name}</span>
                      {fc.rating && (
                        <span className="ml-2 px-2 py-0.5 rounded bg-black/30 text-indigo-200">
                          Rating: {fc.rating}
                        </span>
                      )}
                      <span className="ml-2 text-text/60">({fc.match_type} match)</span>
                      {fc.reviewed_claim && (
                        <p className="text-text/75 mt-1">"{fc.reviewed_claim}"</p>
                      )}
                    </div>
                    {fc.url && (
                      <a
                        href={fc.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:text-indigo-300 font-medium"
                      >
                        Review <BiLinkExternal />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Passages */}
          <PassageSection
            title="Supporting Evidence"
            accentClass="text-emerald-300"
            passages={claim.supporting_passages}
          />
          <PassageSection
            title="Contradicting Evidence"
            accentClass="text-red-300"
            passages={claim.contradicting_passages}
          />
          <PassageSection
            title="Contextual Evidence"
            accentClass="text-sky-300"
            passages={claim.contextual_passages}
          />

          {/* Sufficiency Signals & Limitations */}
          {claim.sufficiency_signals && (
            <div className="p-3.5 rounded-xl bg-black/25 border border-white/5 text-xs text-text/70 flex flex-wrap gap-3">
              <span>
                Independent Supporting Groups:{' '}
                <strong className="text-white">
                  {claim.sufficiency_signals.supporting_independent_groups}
                </strong>
              </span>
              <span>
                Independent Contradicting Groups:{' '}
                <strong className="text-white">
                  {claim.sufficiency_signals.contradicting_independent_groups}
                </strong>
              </span>
              <span>
                Primary Direct Record:{' '}
                <strong className="text-white">
                  {claim.sufficiency_signals.has_direct_primary_support ||
                  claim.sufficiency_signals.has_direct_primary_contradiction
                    ? 'Yes'
                    : 'No'}
                </strong>
              </span>
            </div>
          )}

          {claim.limitations && claim.limitations.length > 0 && (
            <div className="text-[11px] text-text/55 space-y-1">
              <p className="uppercase tracking-wider font-semibold text-text/40">
                Evidence Limitations
              </p>
              <ul className="list-disc list-inside space-y-0.5">
                {claim.limitations.map((lim, idx) => (
                  <li key={idx}>{lim}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function EvidenceReportCard({
  report,
}: {
  report: VerificationReport | null;
}) {
  if (!report) return null;

  const presentation = getOutcomePresentation(report.overall_outcome);
  const Icon = presentation.Icon;

  return (
    <div
      className={`w-full max-w-4xl mx-auto rounded-3xl border ${presentation.cardBorder} bg-card/70 backdrop-blur-2xl shadow-[0_8px_32px_rgba(0,0,0,0.45)] overflow-hidden p-6 sm:p-8 space-y-8`}
    >
      {/* Overall Outcome Header */}
      <div className="border-b border-white/10 pb-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-text/70">
            <BiShieldQuarter className="text-xl text-primary" />
            <span className="text-xs font-semibold uppercase tracking-widest">
              EvidenceLens Verification Report
            </span>
          </div>
          <span className="text-xs text-text/50">
            Language: {report.input_language} · Claims: {report.claims.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className={`inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full border font-bold text-base ${presentation.badgeClass}`}
          >
            <Icon className="text-xl" />
            {report.overall_outcome}
          </div>

          {report.previously_fact_checked && (
            <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-indigo-500/20 border border-indigo-400/35 text-indigo-200 text-xs font-semibold">
              Previously fact-checked
            </span>
          )}
        </div>

        <p className="text-sm text-text/70 leading-relaxed">{presentation.summary}</p>

        {report.abstention_reason && (
          <div className="p-4 rounded-xl bg-slate-900/70 border border-slate-600/40 text-xs text-slate-200">
            <strong className="uppercase tracking-wider text-slate-400 block mb-1">
              Abstention Explanation
            </strong>
            {report.abstention_reason}
          </div>
        )}

        {report.source_url && (
          <div className="text-xs text-text/60">
            Submitted URL:{' '}
            <a
              href={report.source_url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline break-all"
            >
              {report.source_url}
            </a>
          </div>
        )}
      </div>

      {/* Atomic Claim Reports */}
      <div className="space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-text/60">
          Claim-Level Evidence & Conflict Breakdown
        </h3>
        {report.claims.map((claim) => (
          <ClaimCard key={claim.claim_id} claim={claim} />
        ))}
      </div>

      {/* Global Limitations */}
      {report.limitations && report.limitations.length > 0 && (
        <div className="p-4 rounded-xl bg-black/25 border border-white/10 text-xs text-text/65 space-y-1.5">
          <p className="font-semibold uppercase tracking-wider text-text/50">
            Overall Retrieval & Evidence Limitations
          </p>
          <ul className="list-disc list-inside space-y-1">
            {report.limitations.map((lim, idx) => (
              <li key={idx}>{lim}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
