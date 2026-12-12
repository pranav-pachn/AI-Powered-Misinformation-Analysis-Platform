import { useState, useRef, useEffect } from 'react';
import {
  BiLinkAlt,
  BiCheckCircle,
  BiTargetLock,
  BiData,
  BiCubeAlt,
  BiAnalyse,
} from 'react-icons/bi';
import { motion, AnimatePresence } from 'framer-motion';
import NewsInput from '../components/NewsInput';
import ClaimReviewStep from '../components/ClaimReviewStep';
import EvidenceReportCard from '../components/EvidenceReportCard';
import Loader from '../components/Loader';
import GlobeBackground from '../components/GlobeBackground';
import { extractClaimsFromInput, verifyClaims } from '../services/api';
import { useToast } from '../context/ToastContext';
import type {
  ArticleMetadata,
  ExtractedClaim,
  VerificationReport,
} from '../types';

export default function Home() {
  const [extracting, setExtracting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');

  const [pendingText, setPendingText] = useState('');
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);
  const [pendingInputType, setPendingInputType] = useState<'text' | 'url' | 'screenshot'>('text');
  const [pendingMetadata, setPendingMetadata] = useState<ArticleMetadata | null>(null);
  const [pendingLanguage, setPendingLanguage] = useState('en');
  const [extractedClaims, setExtractedClaims] = useState<ExtractedClaim[] | null>(null);

  const [report, setReport] = useState<VerificationReport | null>(null);
  const { showToast } = useToast();
  const resultRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (report && !verifying && resultRef.current) {
      setTimeout(() => {
        resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 100);
    }
  }, [report, verifying]);

  const handleExtractText = async (
    text: string,
    inputType: 'text' | 'screenshot'
  ) => {
    try {
      setExtracting(true);
      setError('');
      setReport(null);
      setExtractedClaims(null);

      const res = await extractClaimsFromInput({ text });
      setPendingText(text);
      setPendingUrl(null);
      setPendingInputType(inputType);
      setPendingMetadata(null);
      setPendingLanguage(res.extraction.input_language);
      setExtractedClaims(res.extraction.claims);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Claim extraction failed.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setExtracting(false);
    }
  };

  const handleExtractUrl = async (url: string) => {
    try {
      setExtracting(true);
      setError('');
      setReport(null);
      setExtractedClaims(null);

      const res = await extractClaimsFromInput({ url });
      setPendingText(res.extracted_text || '');
      setPendingUrl(res.source_url || url);
      setPendingInputType('url');
      setPendingMetadata(res.article_metadata || null);
      setPendingLanguage(res.extraction.input_language);
      setExtractedClaims(res.extraction.claims);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to extract URL claims.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setExtracting(false);
    }
  };

  const handleConfirmVerify = async () => {
    if (!extractedClaims || extractedClaims.length === 0) return;

    try {
      setVerifying(true);
      setError('');

      const verified = await verifyClaims({
        text: pendingText || undefined,
        url: pendingUrl || undefined,
        input_type: pendingInputType,
        confirmed_claims: extractedClaims,
        article_metadata: pendingMetadata,
      });

      setReport(verified);
      setExtractedClaims(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Evidence verification failed.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setVerifying(false);
    }
  };

  const handleResetReview = () => {
    setExtractedClaims(null);
    setPendingText('');
    setPendingUrl(null);
    setPendingMetadata(null);
    setError('');
  };

  return (
    <div className="relative min-h-screen bg-background text-text overflow-hidden pb-20">
      <GlobeBackground />

      <main className="relative z-10 max-w-5xl mx-auto px-6 pt-28">
        <section className="text-center mb-16">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full border border-primary/30 bg-primary/10 backdrop-blur-md mb-8"
          >
            <BiAnalyse className="text-primary" />
            <span className="text-xs uppercase tracking-widest text-primary font-medium">
              EvidenceLens · Evidence-Grounded Verification
            </span>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.1 }}
            className="text-5xl sm:text-6xl md:text-7xl font-bold tracking-tight leading-tight mb-6"
          >
            Verify Claims with <br />
            <span className="bg-gradient-to-r from-primary via-indigo-400 to-sky-400 bg-clip-text text-transparent drop-shadow-[0_0_20px_rgba(99,102,241,0.5)]">
              Retrieved Evidence
            </span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.2 }}
            className="text-lg sm:text-xl text-text/60 max-w-2xl mx-auto mb-10 leading-relaxed font-light"
          >
            Extract atomic English, Hindi, and Hinglish claims, check published fact-checks and source timelines, detect conflicts, and abstain when evidence is insufficient.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, delay: 0.3 }}
            className="flex flex-col sm:flex-row items-center justify-center gap-4"
          >
            <a
              href="#analyze"
              className="px-8 py-3.5 rounded-full bg-primary hover:bg-primary/90 text-white font-medium shadow-[0_0_30px_rgba(99,102,241,0.4)] transition-all flex items-center gap-2"
            >
              <BiTargetLock size={18} /> Investigate Claim
            </a>
            <a
              href="#features"
              className="px-8 py-3.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-white font-medium backdrop-blur-lg transition-all"
            >
              Verification Pipeline
            </a>
          </motion.div>
        </section>

        <section id="analyze" className="mb-20 scroll-mt-32">
          <div className="glass-card p-6 sm:p-10">
            <div className="flex items-center gap-3 mb-6">
              <BiCubeAlt className="text-2xl text-primary" />
              <div>
                <h3 className="text-xl font-semibold text-white tracking-tight">
                  Claim Investigation Workspace
                </h3>
                <p className="text-sm text-text/50 mt-0.5">
                  Submit text, an article URL, or a screenshot for atomic claim extraction & evidence verification
                </p>
              </div>
            </div>

            {error && (
              <div className="mb-6 w-full p-4 bg-danger/10 border border-danger/30 rounded-xl text-danger text-sm text-center font-medium">
                {error}
              </div>
            )}

            <NewsInput
              onExtractText={handleExtractText}
              onExtractUrl={handleExtractUrl}
              isLoading={extracting || verifying}
            />

            {extractedClaims && (
              <ClaimReviewStep
                claims={extractedClaims}
                inputLanguage={pendingLanguage}
                sourceUrl={pendingUrl}
                isVerifying={verifying}
                onChangeClaims={setExtractedClaims}
                onConfirmVerify={handleConfirmVerify}
                onCancel={handleResetReview}
              />
            )}
          </div>
        </section>

        <AnimatePresence>
          {(extracting || verifying) && (
            <motion.section
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="max-w-3xl mx-auto overflow-hidden mb-12"
            >
              <div className="glass p-8 rounded-2xl text-center space-y-6">
                <Loader />
                <div className="space-y-3 text-sm font-mono tracking-wider">
                  <p className="text-primary flex items-center justify-center gap-3">
                    <BiData size={16} />
                    {extracting
                      ? 'Extracting & normalizing atomic claims...'
                      : 'Retrieving ClaimReview & web passages...'}
                  </p>
                  {verifying && (
                    <>
                      <p className="text-accent flex items-center justify-center gap-3">
                        <BiTargetLock size={16} /> Running temporal consistency & conflict checks...
                      </p>
                      <p className="text-sky-400 flex items-center justify-center gap-3">
                        <BiCheckCircle size={16} /> Evaluating composite abstention gate...
                      </p>
                    </>
                  )}
                </div>
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {report && !verifying && (
            <motion.section
              initial={{ opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.6 }}
              ref={resultRef}
              className="mb-24"
            >
              <EvidenceReportCard report={report} />
            </motion.section>
          )}
        </AnimatePresence>

        <section id="features" className="py-12 mb-20 scroll-mt-32">
          <div className="text-center mb-12">
            <h2 className="text-3xl font-bold text-white mb-4">
              Evidence-Grounded Verification Pipeline
            </h2>
            <p className="text-text/60">
              Built for composite abstention, temporal awareness, and citation transparency.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="glass p-6 rounded-2xl border border-white/5 hover:border-primary/30 transition-colors">
              <div className="w-10 h-10 rounded-lg bg-primary/20 flex items-center justify-center text-primary mb-4">
                <BiTargetLock size={20} />
              </div>
              <h3 className="text-white font-medium mb-2">Atomic Decomposition</h3>
              <p className="text-sm text-text/60 leading-relaxed">
                Separates verifiable assertions in English, Hindi, and Hinglish from opinions, predictions, and rhetoric.
              </p>
            </div>

            <div className="glass p-6 rounded-2xl border border-white/5 hover:border-accent/30 transition-colors">
              <div className="w-10 h-10 rounded-lg bg-accent/20 flex items-center justify-center text-accent mb-4">
                <BiAnalyse size={20} />
              </div>
              <h3 className="text-white font-medium mb-2">Temporal & Conflict Analysis</h3>
              <p className="text-sm text-text/60 leading-relaxed">
                Detects recycled older events, stale statistics, and genuine conflicts across independent sources.
              </p>
            </div>

            <div className="glass p-6 rounded-2xl border border-white/5 hover:border-sky-400/30 transition-colors">
              <div className="w-10 h-10 rounded-lg bg-sky-400/20 flex items-center justify-center text-sky-400 mb-4">
                <BiLinkAlt size={20} />
              </div>
              <h3 className="text-white font-medium mb-2">Composite Abstention</h3>
              <p className="text-sm text-text/60 leading-relaxed">
                Abstains with explicit reasons whenever independent, temporally consistent evidence is lacking.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
