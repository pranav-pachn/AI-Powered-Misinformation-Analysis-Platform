import { BiCheckShield, BiEditAlt, BiX, BiCalendar, BiMap } from 'react-icons/bi';
import type { ExtractedClaim } from '../types';

interface ClaimReviewStepProps {
  claims: ExtractedClaim[];
  inputLanguage: string;
  sourceUrl?: string | null;
  isVerifying: boolean;
  onChangeClaims: (updated: ExtractedClaim[]) => void;
  onConfirmVerify: () => void | Promise<void>;
  onCancel: () => void;
}

export default function ClaimReviewStep({
  claims,
  inputLanguage,
  sourceUrl,
  isVerifying,
  onChangeClaims,
  onConfirmVerify,
  onCancel,
}: ClaimReviewStepProps) {
  const updateClaimField = <K extends keyof ExtractedClaim>(
    index: number,
    field: K,
    value: ExtractedClaim[K]
  ) => {
    onChangeClaims(
      claims.map((claim, idx) =>
        idx === index ? { ...claim, [field]: value } : claim
      )
    );
  };

  const verifiableCount = claims.filter((c) => c.is_verifiable).length;

  return (
    <div className="w-full max-w-3xl mx-auto space-y-6 border-t border-white/10 pt-6 mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-base font-semibold text-white flex items-center gap-2">
            <BiEditAlt className="text-primary" />
            Review & Confirm Extracted Claims ({claims.length})
          </h4>
          <p className="text-xs text-text/50 mt-0.5">
            Verify or refine the normalized claims before EvidenceLens retrieves external evidence.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-text/70">
            Language: {inputLanguage}
          </span>
          {sourceUrl && (
            <span className="text-[11px] px-2.5 py-1 rounded-full bg-primary/15 border border-primary/30 text-indigo-300 max-w-[200px] truncate">
              {sourceUrl}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-4">
        {claims.map((claim, idx) => (
          <div
            key={claim.claim_id}
            className={`p-4 rounded-xl border ${
              claim.is_verifiable
                ? 'border-white/10 bg-black/25'
                : 'border-amber-500/20 bg-amber-500/5'
            } space-y-3`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-primary">
                  {claim.claim_id}
                </span>
                <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 text-text/60">
                  {claim.language}
                </span>
              </div>

              <label className="inline-flex items-center gap-2 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={claim.is_verifiable}
                  disabled={isVerifying}
                  onChange={(e) =>
                    updateClaimField(idx, 'is_verifiable', e.target.checked)
                  }
                  className="rounded border-white/20 bg-black/40 text-primary focus:ring-primary"
                />
                <span
                  className={
                    claim.is_verifiable ? 'text-emerald-300 font-medium' : 'text-amber-300'
                  }
                >
                  {claim.is_verifiable
                    ? 'Verifiable Claim'
                    : `Non-verifiable (${claim.non_verifiable_reason || 'excluded'})`}
                </span>
              </label>
            </div>

            <div className="text-xs text-text/60">
              <span className="uppercase tracking-wider text-[10px] text-text/40 block mb-1">
                Original Statement
              </span>
              <p className="text-white/85">{claim.original_text}</p>
            </div>

            <div>
              <label className="uppercase tracking-wider text-[10px] text-text/40 block mb-1">
                Normalized Claim (Editable)
              </label>
              <textarea
                value={claim.normalized_english}
                disabled={isVerifying}
                rows={2}
                onChange={(e) =>
                  updateClaimField(idx, 'normalized_english', e.target.value)
                }
                className="w-full p-2.5 bg-background/60 border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:border-primary"
              />
            </div>

            <div className="flex flex-wrap gap-2 text-[11px] text-text/60">
              {claim.claim_date && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5">
                  <BiCalendar /> Claim Date: {claim.claim_date}
                </span>
              )}
              {claim.event_date && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5">
                  <BiCalendar /> Event Date: {claim.event_date}
                </span>
              )}
              {claim.reference_period && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5">
                  Period: {claim.reference_period}
                </span>
              )}
              {claim.location && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5">
                  <BiMap /> {claim.location}
                </span>
              )}
              {claim.entities.map((entity) => (
                <span
                  key={entity}
                  className="px-2 py-0.5 rounded bg-primary/10 text-indigo-300 border border-primary/20"
                >
                  {entity}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={isVerifying}
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-sm text-text/80 disabled:opacity-50"
        >
          <BiX /> Reset
        </button>

        <button
          type="button"
          onClick={() => void onConfirmVerify()}
          disabled={isVerifying || claims.length === 0}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-semibold shadow-lg shadow-primary/30 disabled:opacity-50"
        >
          <BiCheckShield className="text-lg" />
          {isVerifying
            ? 'Retrieving & Verifying Evidence...'
            : verifiableCount > 0
              ? `Verify ${verifiableCount} Claim${verifiableCount > 1 ? 's' : ''} Against Evidence`
              : 'Record Abstention Result'}
        </button>
      </div>
    </div>
  );
}
