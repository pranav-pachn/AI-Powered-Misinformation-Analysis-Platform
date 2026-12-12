import { useEffect, useState } from 'react';
import {
  BiPulse,
  BiBarChartSquare,
  BiCheckShield,
  BiTimeFive,
  BiBookmarkAlt,
} from 'react-icons/bi';
import { motion } from 'framer-motion';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import { getAnalytics } from '../services/api';
import Loader from '../components/Loader';
import type { AnalyticsData } from '../types';

const tooltipStyle = {
  backgroundColor: 'rgba(15, 23, 42, 0.95)',
  borderColor: 'rgba(255, 255, 255, 0.12)',
  borderRadius: '10px',
  color: '#e2e8f0',
  fontSize: '12px',
};

export default function DashboardPage() {
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    async function loadAnalytics() {
      try {
        setLoading(true);
        setError('');
        const data = await getAnalytics();
        setAnalytics(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load analytics.');
      } finally {
        setLoading(false);
      }
    }

    void loadAnalytics();
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-background border-t border-white/5 pt-24 pb-16 flex items-center justify-center">
        <Loader />
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-background pt-24 pb-16 flex items-center justify-center px-6">
        <div className="glass-card max-w-lg p-8 border-danger/30 text-center">
          <BiPulse className="mx-auto text-4xl text-danger mb-4" />
          <h2 className="text-xl font-bold text-white mb-2">System Error</h2>
          <p className="text-danger/80 text-sm">{error}</p>
        </div>
      </div>
    );
  }

  if (!analytics) {
    return null;
  }

  const outcomeData = [
    { name: 'Supports', value: analytics.outcome_counts.supports, color: '#22c55e' },
    { name: 'Contradicts', value: analytics.outcome_counts.contradicts, color: '#ef4444' },
    { name: 'Conflicting', value: analytics.outcome_counts.conflicting, color: '#f59e0b' },
    { name: 'Insufficient', value: analytics.outcome_counts.insufficient, color: '#94a3b8' },
  ];

  const sourceCategoryData = Object.entries(
    analytics.retrieval_stats.by_source_category || {}
  ).map(([name, count]) => ({
    name,
    count,
  }));

  const retrievalMethodData = Object.entries(
    analytics.retrieval_stats.by_method || {}
  ).map(([name, count]) => ({
    name,
    count,
  }));

  const trendData = analytics.daily_trend || [];

  const containerVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: { staggerChildren: 0.08 },
    },
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 20 },
    show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: 'easeOut' as const } },
  };

  return (
    <div className="min-h-screen bg-background text-text pt-24 pb-20 relative overflow-hidden flex flex-col">
      <div className="absolute inset-0 z-0 pointer-events-none">
        <div className="absolute top-20 left-10 w-[500px] h-[500px] bg-primary/5 rounded-full blur-[120px]" />
        <div className="absolute bottom-10 right-10 w-[600px] h-[600px] bg-sky-500/5 rounded-full blur-[150px]" />
      </div>

      <main className="relative z-10 max-w-7xl mx-auto px-6 w-full flex-grow flex flex-col">
        <header className="mb-10 border-b border-white/5 pb-8">
          <div className="flex items-center gap-3 mb-3">
            <span className="p-2 rounded-xl bg-primary/20 text-primary border border-primary/20">
              <BiPulse className="text-2xl" />
            </span>
            <h1 className="text-3xl font-bold text-white tracking-tight">
              Verification Analytics
            </h1>
          </div>
          <p className="text-text/60 max-w-3xl leading-relaxed font-light text-sm">
            Real-time metrics across verified analyses, 4-class evidence outcomes, temporal mismatches, prior fact-check matches, and evidence retrieval sources.
          </p>
        </header>

        <motion.div
          className="flex-grow flex flex-col"
          variants={containerVariants}
          initial="hidden"
          animate="show"
        >
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-8 w-full">
            {[
              {
                label: 'Total Analyses',
                value: analytics.total_analyses,
                icon: BiBarChartSquare,
                color: 'text-sky-400',
                bg: 'bg-sky-400/10',
              },
              {
                label: 'Total Claims Processed',
                value: analytics.total_claims,
                icon: BiCheckShield,
                color: 'text-indigo-400',
                bg: 'bg-indigo-400/10',
              },
              {
                label: 'Previously Fact-Checked',
                value: analytics.previously_fact_checked_count,
                icon: BiBookmarkAlt,
                color: 'text-emerald-400',
                bg: 'bg-emerald-400/10',
              },
              {
                label: 'Temporal Mismatches',
                value: analytics.temporal_mismatch_count,
                icon: BiTimeFive,
                color: 'text-amber-400',
                bg: 'bg-amber-400/10',
              },
            ].map((stat, idx) => (
              <motion.div
                key={idx}
                variants={itemVariants}
                className="glass-card p-6 flex items-center justify-between border-white/5"
              >
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-widest text-text/40 mb-2">
                    {stat.label}
                  </p>
                  <p className="text-3xl font-bold text-white tracking-tight">{stat.value}</p>
                </div>
                <div
                  className={`w-12 h-12 rounded-2xl ${stat.bg} ${stat.color} flex items-center justify-center border border-white/5`}
                >
                  <stat.icon className="text-2xl" />
                </div>
              </motion.div>
            ))}
          </section>

          <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-8">
            <motion.div
              variants={itemVariants}
              className="glass-card p-6 border-white/5 flex flex-col h-[380px]"
            >
              <div className="flex items-center gap-2 mb-4">
                <span className="w-2 h-2 rounded-full bg-primary" />
                <h2 className="text-sm font-semibold text-white tracking-wide">
                  4-Class Evidence Outcomes
                </h2>
              </div>
              {analytics.total_analyses === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-text/40">
                  Verify claims to populate outcome distribution.
                </div>
              ) : (
                <div className="flex-1 min-h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={outcomeData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="45%"
                        innerRadius={50}
                        outerRadius={84}
                        paddingAngle={3}
                      >
                        {outcomeData.map((entry) => (
                          <Cell key={entry.name} fill={entry.color} stroke={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={tooltipStyle} />
                      <Legend verticalAlign="bottom" wrapperStyle={{ fontSize: '12px' }} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </motion.div>

            <motion.div
              variants={itemVariants}
              className="glass-card p-6 border-white/5 lg:col-span-2 flex flex-col h-[380px]"
            >
              <div className="flex items-center gap-2 mb-4">
                <span className="w-2 h-2 rounded-full bg-sky-400" />
                <h2 className="text-sm font-semibold text-white tracking-wide">
                  Retrieved Evidence by Source Category
                </h2>
              </div>
              {sourceCategoryData.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-text/40">
                  No retrieved evidence items stored yet.
                </div>
              ) : (
                <div className="flex-1 min-h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={sourceCategoryData} margin={{ top: 10, right: 16, left: -10, bottom: 8 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />
                      <XAxis
                        dataKey="name"
                        tick={{ fill: 'rgba(255,255,255,0.6)', fontSize: 11 }}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: 'rgba(255,255,255,0.6)', fontSize: 12 }}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Bar dataKey="count" name="Passages" fill="#6366f1" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </motion.div>

            <motion.div
              variants={itemVariants}
              className="glass-card p-6 border-white/5 flex flex-col h-[340px]"
            >
              <div className="flex items-center gap-2 mb-4">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <h2 className="text-sm font-semibold text-white tracking-wide">
                  Retrieval Channels
                </h2>
              </div>
              {retrievalMethodData.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-text/40">
                  No retrieval telemetry yet.
                </div>
              ) : (
                <div className="flex-1 min-h-[210px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={retrievalMethodData} margin={{ top: 10, right: 12, left: -14, bottom: 8 }}>
                      <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />
                      <XAxis
                        dataKey="name"
                        tick={{ fill: 'rgba(255,255,255,0.6)', fontSize: 11 }}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: 'rgba(255,255,255,0.6)', fontSize: 12 }}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Bar dataKey="count" name="Retrieved" fill="#22c55e" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </motion.div>

            <motion.div
              variants={itemVariants}
              className="glass-card p-6 border-white/5 lg:col-span-2 flex flex-col h-[340px]"
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-primary" />
                  <h2 className="text-sm font-semibold text-white tracking-wide">
                    Verification Throughput
                  </h2>
                </div>
                <span className="text-xs text-text/40 bg-black/20 px-3 py-1 rounded-full font-mono">
                  {trendData.length > 0
                    ? `Peak: ${Math.max(...trendData.map((t) => t.count))} / day`
                    : 'Awaiting data'}
                </span>
              </div>

              {trendData.length === 0 ? (
                <div className="flex-1 flex items-center justify-center border border-white/5 rounded-xl bg-black/10 text-xs text-text/40">
                  Begin verifying claims to generate throughput telemetry.
                </div>
              ) : (
                <div className="flex-1 min-h-[210px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={trendData} margin={{ top: 10, right: 16, left: -10, bottom: 8 }}>
                      <defs>
                        <linearGradient id="throughputGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6366f1" stopOpacity={0.4} />
                          <stop offset="95%" stopColor="#6366f1" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="4 4" />
                      <XAxis
                        dataKey="date"
                        tick={{ fill: 'rgba(255,255,255,0.55)', fontSize: 12 }}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: 'rgba(255,255,255,0.55)', fontSize: 12 }}
                      />
                      <Tooltip contentStyle={tooltipStyle} />
                      <Area
                        type="monotone"
                        dataKey="count"
                        name="Verifications"
                        stroke="#6366f1"
                        strokeWidth={2}
                        fill="url(#throughputGradient)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </motion.div>
          </section>
        </motion.div>
      </main>
    </div>
  );
}
