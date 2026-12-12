import { useEffect, useState, type FormEvent } from 'react';
import {
  BiGitCompare,
  BiPlus,
  BiTrash,
  BiGlobe,
  BiShieldQuarter,
  BiTimeFive,
} from 'react-icons/bi';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';
import { compareSources, getSourcesSummary } from '../services/api';
import { useToast } from '../context/ToastContext';
import Loader from '../components/Loader';
import type { SourceComparisonResult, SourceSummaryItem } from '../types';

export default function SourcesPage() {
  const [urls, setUrls] = useState<string[]>(['', '']);
  const [comparing, setComparing] = useState(false);
  const [comparisonResult, setComparisonResult] =
    useState<SourceComparisonResult | null>(null);
  const [trackedSources, setTrackedSources] = useState<SourceSummaryItem[]>([]);
  const [loadingTracked, setLoadingTracked] = useState(true);
  const { showToast } = useToast();

  useEffect(() => {
    async function loadTracked() {
      try {
        setLoadingTracked(true);
        const data = await getSourcesSummary();
        setTrackedSources(data);
      } catch (err) {
        console.error('Failed to load sources:', err);
      } finally {
        setLoadingTracked(false);
      }
    }

    void loadTracked();
  }, []);

  const handleUrlChange = (index: number, value: string) => {
    setUrls((prev) => prev.map((item, i) => (i === index ? value : item)));
  };

  const addUrlField = () => {
    if (urls.length < 4) {
      setUrls((prev) => [...prev, '']);
    }
  };

  const removeUrlField = (index: number) => {
    if (urls.length > 2) {
      setUrls((prev) => prev.filter((_, i) => i !== index));
    }
  };

  const handleCompare = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleaned = urls.map((u) => u.trim()).filter(Boolean);
    if (cleaned.length < 2) {
      showToast('Enter at least 2 article URLs to compare.', 'error');
      return;
    }

    try {
      setComparing(true);
      setComparisonResult(null);
      const data = await compareSources(cleaned);
      setComparisonResult(data);
      const refreshed = await getSourcesSummary();
      setTrackedSources(refreshed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Source comparison failed.';
      showToast(msg, 'error');
    } finally {
      setComparing(false);
    }
  };

  return (
    <div className="min-h-screen bg-background text-text pt-24 pb-20 px-6">
      <div className="max-w-6xl mx-auto space-y-10">
        <header className="border-b border-white/5 pb-8">
          <div className="flex items-center gap-3 mb-3">
            <span className="p-2.5 rounded-xl bg-primary/20 text-primary border border-primary/20">
              <BiGitCompare className="text-2xl" />
            </span>
            <h1 className="text-3xl font-bold text-white tracking-tight">
              Source Categorization & Cross-Source Comparison
            </h1>
          </div>
          <p className="text-text/60 max-w-3xl text-sm leading-relaxed">
            Compare coverage across multiple article URLs using EvidenceLens verification outcomes, transparent publisher categorization, and temporal consistency signals — without arbitrary reliability scores.
          </p>
        </header>

        <section className="glass-card p-6 sm:p-8 border-white/10">
          <h2 className="text-lg font-semibold text-white mb-2">
            Cross-Source Article Comparison
          </h2>
          <p className="text-xs text-text/50 mb-6">
            Provide 2 to 4 article URLs to compare extracted claims, evidence outcomes, publisher categories, and temporal warnings.
          </p>

          <form onSubmit={(e) => void handleCompare(e)} className="space-y-4">
            <div className="space-y-3">
              {urls.map((urlValue, idx) => (
                <div key={idx} className="flex items-center gap-3">
                  <input
                    type="url"
                    value={urlValue}
                    onChange={(e) => handleUrlChange(idx, e.target.value)}
                    placeholder={`Source URL #${idx + 1} (https://...)`}
                    disabled={comparing}
                    required
                    className="flex-1 p-3.5 bg-background/50 border border-white/10 rounded-xl text-text placeholder-text/40 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary text-sm"
                  />
                  {urls.length > 2 && (
                    <button
                      type="button"
                      onClick={() => removeUrlField(idx)}
                      disabled={comparing}
                      className="p-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-300 border border-red-500/20 transition-colors"
                      aria-label={`Remove URL ${idx + 1}`}
                    >
                      <BiTrash />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={addUrlField}
                disabled={comparing || urls.length >= 4}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-white disabled:opacity-40 transition-colors"
              >
                <BiPlus /> Add Another Source ({urls.length}/4)
              </button>

              <button
                type="submit"
                disabled={comparing}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-semibold shadow-lg shadow-primary/30 disabled:opacity-50 transition-all"
              >
                <BiGitCompare />
                {comparing ? 'Comparing Sources...' : 'Compare Sources'}
              </button>
            </div>
          </form>

          {comparing && (
            <div className="mt-8">
              <Loader />
            </div>
          )}

          {comparisonResult && !comparing && (
            <div className="mt-8 space-y-6 border-t border-white/10 pt-8">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-xl bg-black/25 border border-white/10">
                  <p className="text-[11px] uppercase tracking-wider text-text/40 font-semibold">
                    Cross-Source Consensus
                  </p>
                  <p className="text-base font-bold text-white mt-1">
                    {comparisonResult.comparison.consensus_outcome}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-black/25 border border-white/10">
                  <p className="text-[11px] uppercase tracking-wider text-text/40 font-semibold">
                    Total Claims Evaluated
                  </p>
                  <p className="text-2xl font-bold text-primary mt-1">
                    {comparisonResult.comparison.total_claims_extracted}
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-black/25 border border-white/10">
                  <p className="text-[11px] uppercase tracking-wider text-text/40 font-semibold">
                    Temporal Warnings
                  </p>
                  <p className="text-2xl font-bold text-amber-400 mt-1">
                    {comparisonResult.comparison.temporal_warnings_count}
                  </p>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-black/20 border border-white/5 h-[250px]">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-text/60 mb-4">
                  Outcome Distribution Across Compared Sources
                </h3>
                <ResponsiveContainer width="100%" height="85%">
                  <BarChart
                    data={[
                      { name: 'Supports', count: comparisonResult.comparison.outcome_counts.supports, fill: '#22c55e' },
                      { name: 'Contradicts', count: comparisonResult.comparison.outcome_counts.contradicts, fill: '#ef4444' },
                      { name: 'Conflicting', count: comparisonResult.comparison.outcome_counts.conflicting, fill: '#f59e0b' },
                      { name: 'Insufficient', count: comparisonResult.comparison.outcome_counts.insufficient, fill: '#94a3b8' },
                    ]}
                  >
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />
                    <XAxis dataKey="name" tick={{ fill: '#cbd5e1', fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#cbd5e1', fontSize: 12 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'rgba(15, 23, 42, 0.95)',
                        borderColor: 'rgba(255,255,255,0.1)',
                        borderRadius: '8px',
                      }}
                    />
                    <Bar dataKey="count" name="Sources" radius={[6, 6, 0, 0]}>
                      {['#22c55e', '#ef4444', '#f59e0b', '#94a3b8'].map((color, idx) => (
                        <Cell key={idx} fill={color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {comparisonResult.sources.map((src, idx) => (
                  <div
                    key={idx}
                    className="p-5 rounded-2xl bg-black/25 border border-white/10 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-primary uppercase tracking-wider">
                            {src.domain || 'Unknown Domain'}
                          </span>
                          {src.source_category && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 border border-white/10 text-text/75">
                              {src.source_category}
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-semibold text-white truncate mt-1">
                          {src.title || src.url}
                        </h4>
                      </div>
                    </div>

                    {src.error ? (
                      <p className="text-xs text-red-300">{src.error}</p>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-3 py-1 rounded-full text-xs font-semibold bg-white/10 text-white">
                            {src.overall_outcome}
                          </span>
                          {src.previously_fact_checked && (
                            <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-indigo-500/20 text-indigo-200 border border-indigo-400/30">
                              Previously fact-checked
                            </span>
                          )}
                        </div>

                        {src.abstention_reason && (
                          <p className="text-xs text-slate-300">{src.abstention_reason}</p>
                        )}

                        {src.temporal_warnings && src.temporal_warnings.length > 0 && (
                          <p className="text-xs text-amber-300 flex items-center gap-1.5">
                            <BiTimeFive /> {src.temporal_warnings[0]}
                          </p>
                        )}

                        <div className="flex flex-wrap gap-2 text-[11px] pt-2 border-t border-white/5 text-text/60">
                          <span>Claims: {src.claims?.length || 0}</span>
                          {src.publication_date && <span>· Published: {src.publication_date}</span>}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        <section className="glass-card p-6 sm:p-8 border-white/10">
          <div className="flex items-center gap-2 mb-6">
            <BiGlobe className="text-xl text-sky-400" />
            <h2 className="text-lg font-semibold text-white">
              Tracked Publishers & Source Categories
            </h2>
          </div>

          {loadingTracked ? (
            <Loader />
          ) : trackedSources.length === 0 ? (
            <div className="p-8 text-center rounded-xl bg-black/20 border border-white/5">
              <BiShieldQuarter className="mx-auto text-3xl text-text/40 mb-3" />
              <p className="text-sm text-text/50">
                No publisher URLs analyzed yet. Verify a URL or compare sources above to inspect source categories.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-white/10 text-left text-xs uppercase tracking-wider text-text/40">
                    <th className="py-3 px-4">Domain</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4 text-center">Articles</th>
                    <th className="py-3 px-4 text-center">Supports</th>
                    <th className="py-3 px-4 text-center">Contradicts</th>
                    <th className="py-3 px-4 text-center">Conflicting</th>
                    <th className="py-3 px-4 text-center">Insufficient</th>
                  </tr>
                </thead>
                <tbody>
                  {trackedSources.map((src) => (
                    <tr
                      key={src.id}
                      className="border-b border-white/5 last:border-0 hover:bg-white/[0.02]"
                    >
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-white">{src.domain}</p>
                        {src.publisher_name !== src.domain && (
                          <p className="text-xs text-text/50">{src.publisher_name}</p>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="px-2.5 py-1 rounded-full text-xs bg-primary/15 text-indigo-300 border border-primary/25">
                          {src.source_category}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-center text-white font-medium">
                        {src.total_articles}
                      </td>
                      <td className="py-3.5 px-4 text-center text-emerald-300">
                        {src.outcome_breakdown.supports}
                      </td>
                      <td className="py-3.5 px-4 text-center text-red-300">
                        {src.outcome_breakdown.contradicts}
                      </td>
                      <td className="py-3.5 px-4 text-center text-amber-300">
                        {src.outcome_breakdown.conflicting}
                      </td>
                      <td className="py-3.5 px-4 text-center text-slate-300">
                        {src.outcome_breakdown.insufficient}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
