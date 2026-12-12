import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateDatasetRecords } from './annotationSchema.js';
import {
  SYSTEM_VARIANTS,
  evaluateSampleWithVariant,
} from './baselines.js';
import { computeAllEvaluationMetrics } from './metrics.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function loadJsonlDataset(datasetPath) {
  const raw = await fs.readFile(path.resolve(datasetPath), 'utf8');
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function formatMarkdownReport(experimentSummary) {
  const lines = [
    `# EvidenceLens Evaluation Report`,
    ``,
    `- **Run Name**: ${experimentSummary.name}`,
    `- **Split**: \`${experimentSummary.split}\``,
    `- **Dataset Size**: ${experimentSummary.dataset_size}`,
    `- **Timestamp**: ${experimentSummary.created_at}`,
    ``,
    `| Variant | Macro-F1 | Accuracy | Abstain P | Abstain R | UVR | Temporal F1 | Citation Faith. | Recall@${experimentSummary.k} |`,
    `|---|---:|---:|---:|---:|---:|---:|---:|---:|`,
  ];

  for (const [variant, res] of Object.entries(experimentSummary.variants)) {
    const m = res.metrics;
    const fmt = (v) => (v === null || v === undefined ? 'N/A' : v.toFixed(4));
    lines.push(
      `| ${variant} | ${fmt(m.four_class_macro_f1)} | ${fmt(m.accuracy)} | ${fmt(m.abstention_precision)} | ${fmt(m.abstention_recall)} | ${fmt(m.unsupported_verdict_rate)} | ${fmt(m.temporal_mismatch_f1)} | ${fmt(m.citation_faithfulness)} | ${fmt(m.retrieval_recall_at_k)} |`
    );
  }

  return lines.join('\n');
}

export async function runExperiment({
  name = 'evidencelens_experiment',
  datasetPath,
  records = null,
  split = 'test',
  variants = [
    SYSTEM_VARIANTS.BASELINE_VANILLA_LLM,
    SYSTEM_VARIANTS.BASELINE_CONVENTIONAL_RAG,
    SYSTEM_VARIANTS.EVIDENCELENS_FULL,
    SYSTEM_VARIANTS.ABLATION_NO_TEMPORAL,
    SYSTEM_VARIANTS.ABLATION_NO_ABSTENTION_GATE,
  ],
  k = 5,
  saveToDb = false,
  prismaClient = null,
  outputDir = null,
  variantOptions = {},
} = {}) {
  const rawRecords = records || (await loadJsonlDataset(datasetPath));
  const dataset = validateDatasetRecords(rawRecords, { expectedSplit: split });

  if (dataset.length === 0) {
    throw new Error(`No samples found for split "${split}".`);
  }

  const variantSummaries = {};

  for (const variant of variants) {
    const predictions = [];
    for (const sample of dataset) {
      const pred = await evaluateSampleWithVariant(
        sample,
        variant,
        variantOptions[variant] || variantOptions.shared || {}
      );
      predictions.push(pred);
    }

    const metrics = computeAllEvaluationMetrics(predictions, { k });
    variantSummaries[variant] = {
      metrics,
      predictions,
    };

    if (saveToDb) {
      let prisma = prismaClient;
      if (!prisma) {
        const { getPrisma } = await import('../config/db.js');
        prisma = getPrisma();
      }
      await prisma.evaluationRun.create({
        data: {
          name,
          systemVariant: variant,
          modelName: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
          datasetSize: dataset.length,
          metrics,
          config: { split, k },
          results: {
            create: predictions.map((p) => ({
              sampleId: p.sample_id,
              language: p.language,
              goldOutcome: p.gold_outcome,
              predictedOutcome: p.predicted_outcome,
              goldTemporalStatus: p.gold_temporal_status || null,
              predictedTemporalStatus: p.predicted_temporal_status || null,
              previouslyFactChecked: Boolean(p.previously_fact_checked),
              abstentionReason: p.abstention_reason || null,
              latencyMs: p.latency_ms ?? null,
              citationCount: p.cited_urls?.length || 0,
              metadata: {
                citedUrls: p.cited_urls,
                retrievedUrls: p.retrieved_urls,
              },
            })),
          },
        },
      });
    }
  }

  const summary = {
    name,
    split,
    dataset_size: dataset.length,
    k,
    created_at: new Date().toISOString(),
    variants: variantSummaries,
  };

  if (outputDir) {
    const resolvedOut = path.resolve(outputDir);
    await fs.mkdir(resolvedOut, { recursive: true });
    const stamp = summary.created_at.replace(/[:.]/g, '-');
    await fs.writeFile(
      path.join(resolvedOut, `${name}_${stamp}.json`),
      JSON.stringify(summary, null, 2),
      'utf8'
    );
    await fs.writeFile(
      path.join(resolvedOut, `${name}_${stamp}.md`),
      formatMarkdownReport(summary),
      'utf8'
    );
  }

  return summary;
}

async function runCli() {
  const args = process.argv.slice(2);
  const datasetArg = args[0];
  if (!datasetArg) {
    console.log(
      'Usage: node evaluation/runEvaluation.js <dataset.jsonl> [--split=test] [--save-db]'
    );
    return;
  }

  const splitArg = args.find((a) => a.startsWith('--split='))?.split('=')[1] || 'test';
  const saveToDb = args.includes('--save-db');
  const outputDir = path.join(__dirname, 'reports');

  const summary = await runExperiment({
    datasetPath: datasetArg,
    split: splitArg,
    saveToDb,
    outputDir,
  });

  console.log(formatMarkdownReport(summary));
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('runEvaluation.js')
) {
  void runCli();
}
