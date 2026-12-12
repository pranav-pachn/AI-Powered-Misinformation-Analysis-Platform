import { useState, useEffect } from 'react';
import {
  BiCheckCircle,
  BiXCircle,
  BiError,
  BiHelpCircle,
  BiRefresh,
  BiSearch,
  BiX,
  BiExpand,
  BiLoader,
  BiTrash,
} from 'react-icons/bi';
import {
  getHistory,
  getArticleDetails,
  clearHistory,
  deleteArticle,
} from '../services/api';
import { useToast } from '../context/ToastContext';
import Loader from './Loader';
import EvidenceReportCard from './EvidenceReportCard';
import type { ArticleDetails, HistoryItem } from '../types';

interface DeleteConfirmTarget {
  id: number;
  title: string;
}

function getOutcomeBadge(outcome: string) {
  switch (outcome) {
    case 'Evidence supports the claim':
      return {
        classes: 'bg-[#22c55e]/20 text-green-300 border-[#22c55e]/30',
        Icon: BiCheckCircle,
      };
    case 'Evidence contradicts the claim':
      return {
        classes: 'bg-[#ef4444]/20 text-red-300 border-[#ef4444]/30',
        Icon: BiXCircle,
      };
    case 'Conflicting evidence':
      return {
        classes: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
        Icon: BiError,
      };
    default:
      return {
        classes: 'bg-slate-700/60 text-slate-200 border-slate-500/40',
        Icon: BiHelpCircle,
      };
  }
}

function DetailsModal({
  article,
  onClose,
}: {
  article: HistoryItem | null;
  onClose: () => void;
}) {
  const [details, setDetails] = useState<ArticleDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  useEffect(() => {
    if (!article) {
      setDetails(null);
      return;
    }

    const fetchDetails = async () => {
      try {
        setLoadingDetails(true);
        const data = await getArticleDetails(article.id);
        setDetails(data);
      } catch (error) {
        console.error('Failed to fetch verification report:', error);
      } finally {
        setLoadingDetails(false);
      }
    };

    void fetchDetails();
  }, [article]);

  if (!article) return null;

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-[#0f172a] border border-slate-700/60 rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="sticky top-0 z-10 bg-[#0f172a]/95 backdrop-blur-md border-b border-slate-700/50 p-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-100">Stored Evidence Report</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Verified on{' '}
              {new Date(article.created_at || article.timestamp || Date.now()).toLocaleString()}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 hover:bg-slate-800/70 rounded-lg transition-colors"
            aria-label="Close details"
          >
            <BiX className="text-2xl text-slate-400" />
          </button>
        </div>

        <div className="p-6">
          {loadingDetails ? (
            <div className="flex items-center justify-center py-12">
              <BiLoader className="text-3xl text-[#6366f1] animate-spin" />
            </div>
          ) : details ? (
            <EvidenceReportCard report={details} />
          ) : (
            <p className="text-sm text-slate-400">Unable to load stored report.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export default function HistoryTable() {
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedArticle, setSelectedArticle] = useState<HistoryItem | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [deleteArticleConfirm, setDeleteArticleConfirm] =
    useState<DeleteConfirmTarget | null>(null);
  const [deletingArticle, setDeletingArticle] = useState(false);
  const { showToast } = useToast();

  const fetchHistory = async () => {
    try {
      setLoading(true);
      setError('');
      const data = await getHistory();
      setHistory(data || []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch history.';
      setError(msg);
      showToast(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchHistory();
  }, []);

  const handleClearHistory = async () => {
    try {
      setClearingHistory(true);
      await clearHistory();
      setHistory([]);
      setShowClearConfirm(false);
      showToast('History cleared successfully!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to clear history.';
      showToast(msg);
    } finally {
      setClearingHistory(false);
    }
  };

  const handleDeleteArticle = async () => {
    if (!deleteArticleConfirm) return;
    try {
      setDeletingArticle(true);
      const { id: articleId, title: articleTitle } = deleteArticleConfirm;
      await deleteArticle(articleId);
      setHistory((prev) => prev.filter((item) => item.id !== articleId));
      setDeleteArticleConfirm(null);
      showToast(`"${articleTitle}" deleted successfully!`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete item.';
      showToast(msg);
    } finally {
      setDeletingArticle(false);
    }
  };

  const filteredHistory = history.filter((item) => {
    const content = item.text || item.content || '';
    const url = item.source_url || '';
    const outcome = item.evidence_outcome || '';
    const searchLower = searchQuery.toLowerCase();
    return (
      content.toLowerCase().includes(searchLower) ||
      url.toLowerCase().includes(searchLower) ||
      outcome.toLowerCase().includes(searchLower)
    );
  });

  if (loading) return <Loader />;

  return (
    <div className="w-full max-w-6xl mx-auto space-y-6">
      {error && (
        <div className="p-6 bg-[#1e293b] border border-[#ef4444]/30 rounded-xl flex items-center justify-between">
          <p className="text-[#ef4444]">{error}</p>
          <button
            onClick={() => void fetchHistory()}
            className="px-4 py-2 bg-[#ef4444]/20 hover:bg-[#ef4444]/30 border border-[#ef4444]/30 rounded-lg transition-colors flex items-center gap-2 text-red-300"
          >
            <BiRefresh /> Retry
          </button>
        </div>
      )}

      {!error && !history.length && (
        <div className="w-full max-w-6xl mx-auto p-12 text-center bg-[#1e293b] rounded-xl border border-slate-700/50">
          <p className="text-slate-400 text-lg">
            No verification history yet. Start by investigating a claim or URL!
          </p>
        </div>
      )}

      {!error && history.length > 0 && (
        <>
          <div className="relative">
            <BiSearch className="absolute left-4 top-1/2 transform -translate-y-1/2 text-slate-500 text-lg" />
            <input
              type="text"
              placeholder="Search verifications by claim text, URL, or outcome..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-12 pr-4 py-3 bg-[#1e293b] border border-slate-700/50 rounded-lg text-slate-300 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-[#6366f1] focus:border-transparent transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-4 top-1/2 transform -translate-y-1/2 text-slate-500 hover:text-slate-300 transition-colors"
                aria-label="Clear search"
              >
                <BiX className="text-lg" />
              </button>
            )}
          </div>

          <div className="flex justify-between items-center gap-3">
            <p className="text-sm text-slate-400">
              Showing {filteredHistory.length} of {history.length} verifications
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => void fetchHistory()}
                disabled={loading}
                className="px-4 py-2 bg-[#6366f1]/20 hover:bg-[#6366f1]/30 border border-[#6366f1]/30 rounded-lg text-indigo-300 transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                <BiRefresh /> Refresh
              </button>
              <button
                onClick={() => setShowClearConfirm(true)}
                disabled={loading || history.length === 0}
                className="px-4 py-2 bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 rounded-lg text-red-300 transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                <BiTrash /> Clear History
              </button>
            </div>
          </div>

          {filteredHistory.length === 0 && (
            <div className="w-full p-12 text-center bg-[#1e293b] rounded-xl border border-slate-700/50">
              <p className="text-slate-400 text-lg">No verifications match your search criteria.</p>
            </div>
          )}

          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-700/50 bg-[#1e293b] shadow-xl">
            <table className="w-full">
              <thead>
                <tr className="border-b border-slate-700/50 text-xs uppercase tracking-wider">
                  <th className="text-left py-4 px-6 text-slate-400 font-bold">Submitted Input</th>
                  <th className="text-left py-4 px-6 text-slate-400 font-bold">Evidence Outcome</th>
                  <th className="text-center py-4 px-6 text-slate-400 font-bold">Claims</th>
                  <th className="text-left py-4 px-6 text-slate-400 font-bold">Date</th>
                  <th className="text-center py-4 px-6 text-slate-400 font-bold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredHistory.map((item, index) => {
                  const badge = getOutcomeBadge(item.evidence_outcome);
                  const Icon = badge.Icon;

                  return (
                    <tr
                      key={item.id || index}
                      className="border-b border-slate-700/30 last:border-0 hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-4 px-6">
                        <p className="text-slate-200 truncate max-w-xs text-sm">
                          {item.title || item.source_url || `${(item.text || item.content || '').substring(0, 65)}...`}
                        </p>
                        <div className="flex gap-2 mt-1 text-[11px] text-slate-400">
                          {item.input_type && <span className="uppercase">{item.input_type}</span>}
                          {item.input_language && <span>· {item.input_language}</span>}
                          {item.source_domain && <span>· {item.source_domain}</span>}
                        </div>
                      </td>
                      <td className="py-4 px-6">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-medium ${badge.classes}`}
                          >
                            <Icon />
                            {item.evidence_outcome}
                          </span>
                          {item.previously_fact_checked && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
                              Fact-checked
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-4 px-6 text-center text-slate-300 text-sm">
                        {item.claims_count ?? 0}
                      </td>
                      <td className="py-4 px-6 text-slate-400 text-xs">
                        {new Date(item.created_at || item.timestamp || Date.now()).toLocaleDateString()}
                      </td>
                      <td className="py-4 px-6 text-center">
                        <div className="flex gap-2 justify-center">
                          <button
                            onClick={() => setSelectedArticle(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#6366f1]/20 hover:bg-[#6366f1]/30 border border-[#6366f1]/30 rounded-lg text-indigo-300 transition-colors text-xs"
                          >
                            <BiExpand /> Report
                          </button>
                          <button
                            onClick={() =>
                              setDeleteArticleConfirm({
                                id: item.id,
                                title:
                                  item.source_url ||
                                  `${(item.text || item.content || '').substring(0, 40)}...`,
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 rounded-lg text-red-300 transition-colors text-xs"
                          >
                            <BiTrash /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="md:hidden space-y-4">
            {filteredHistory.map((item, index) => {
              const badge = getOutcomeBadge(item.evidence_outcome);
              const Icon = badge.Icon;

              return (
                <div
                  key={item.id || index}
                  className="p-4 rounded-xl border border-slate-700/50 bg-[#1e293b] space-y-3"
                >
                  <p className="text-slate-200 text-sm line-clamp-2">
                    {item.title || item.source_url || `${(item.text || item.content || '').substring(0, 100)}...`}
                  </p>
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-medium ${badge.classes}`}
                  >
                    <Icon />
                    {item.evidence_outcome}
                  </span>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setSelectedArticle(item)}
                      className="flex-1 px-3 py-2 bg-[#6366f1]/20 border border-[#6366f1]/30 rounded-lg text-indigo-300 text-xs font-medium flex items-center justify-center gap-1.5"
                    >
                      <BiExpand /> View Report
                    </button>
                    <button
                      onClick={() =>
                        setDeleteArticleConfirm({
                          id: item.id,
                          title:
                            item.source_url ||
                            `${(item.text || item.content || '').substring(0, 40)}...`,
                        })
                      }
                      className="flex-1 px-3 py-2 bg-red-500/20 border border-red-500/30 rounded-lg text-red-300 text-xs font-medium flex items-center justify-center gap-1.5"
                    >
                      <BiTrash /> Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      <DetailsModal article={selectedArticle} onClose={() => setSelectedArticle(null)} />

      {showClearConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#1e293b] border border-red-500/40 rounded-xl max-w-sm w-full shadow-2xl p-6 space-y-6">
            <div>
              <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2 mb-2">
                <BiTrash className="text-red-400 text-2xl" />
                Clear History?
              </h2>
              <p className="text-slate-400 text-sm">
                This will permanently delete all {history.length} verification record
                {history.length !== 1 ? 's' : ''} from your account.
              </p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setShowClearConfirm(false)}
                disabled={clearingHistory}
                className="flex-1 px-4 py-2 bg-slate-700/50 rounded-lg text-slate-200"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleClearHistory()}
                disabled={clearingHistory}
                className="flex-1 px-4 py-2 bg-red-500/90 rounded-lg text-white font-medium flex items-center justify-center gap-2"
              >
                {clearingHistory ? <BiLoader className="animate-spin" /> : <BiTrash />} Clear All
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteArticleConfirm && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#1e293b] border border-red-500/40 rounded-xl max-w-sm w-full shadow-2xl p-6 space-y-6">
            <div>
              <h2 className="text-xl font-bold text-slate-100 flex items-center gap-2 mb-2">
                <BiTrash className="text-red-400 text-2xl" />
                Delete Verification?
              </h2>
              <p className="text-slate-400 text-sm mb-3">
                Are you sure you want to delete this record?
              </p>
              <p className="text-slate-300 text-xs bg-slate-800/40 p-3 rounded border border-slate-700 break-words">
                {deleteArticleConfirm.title}
              </p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteArticleConfirm(null)}
                disabled={deletingArticle}
                className="flex-1 px-4 py-2 bg-slate-700/50 rounded-lg text-slate-200"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleDeleteArticle()}
                disabled={deletingArticle}
                className="flex-1 px-4 py-2 bg-red-500/90 rounded-lg text-white font-medium flex items-center justify-center gap-2"
              >
                {deletingArticle ? <BiLoader className="animate-spin" /> : <BiTrash />} Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
