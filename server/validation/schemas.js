import { z } from 'zod';

export const registerSchema = z
  .object({
    username: z
      .string({ required_error: 'All fields are required.' })
      .trim()
      .min(3, 'Username must be between 3 and 50 characters.')
      .max(50, 'Username must be between 3 and 50 characters.'),
    email: z
      .string({ required_error: 'All fields are required.' })
      .trim()
      .email('Invalid email format.'),
    password: z
      .string({ required_error: 'All fields are required.' })
      .min(6, 'Password must be at least 6 characters.'),
    confirmPassword: z
      .string({ required_error: 'All fields are required.' })
      .min(1, 'All fields are required.'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const loginSchema = z.object({
  email: z
    .string({ required_error: 'Email and password are required.' })
    .trim()
    .min(1, 'Email and password are required.')
    .email('Invalid email format.'),
  password: z
    .string({ required_error: 'Email and password are required.' })
    .min(1, 'Email and password are required.'),
});

export const googleLoginSchema = z.object({
  credential: z
    .string({ required_error: 'Google credential is required.' })
    .trim()
    .min(1, 'Google credential is required.'),
});

export const predictTextSchema = z.object({
  text: z
    .string({ required_error: 'Text is required for analysis.' })
    .trim()
    .min(1, 'Text is required for analysis.'),
});

export const predictUrlSchema = z.object({
  url: z
    .string({ required_error: 'URL is required for analysis.' })
    .trim()
    .min(1, 'URL is required for analysis.')
    .url('Please provide a valid URL (including http/https).'),
});

export const articleIdParamSchema = z.object({
  articleId: z
    .string()
    .regex(/^\d+$/, 'articleId is invalid.')
    .transform((val) => Number(val))
    .refine((val) => Number.isSafeInteger(val) && val > 0, 'articleId is invalid.'),
});

export const compareSourcesSchema = z.object({
  urls: z
    .array(
      z
        .string()
        .trim()
        .url('Each source must be a valid URL (including http/https).')
    )
    .min(2, 'Provide at least 2 article URLs to compare.')
    .max(4, 'You can compare up to 4 sources at once.'),
});

export const aiBiasSchema = z
  .object({
    type: z.string().nullable().optional(),
    score: z.number().min(0).max(1).nullable().optional(),
    emotional_tone: z.string().nullable().optional(),
  })
  .default({});

export const aiClaimSchema = z.object({
  claim_text: z.string().min(1),
  verdict: z.string().min(1),
  confidence: z.number().min(0).max(100),
  explanation: z.string().default(''),
});

export const aiSentenceSchema = z.object({
  sentence_text: z.string().min(1),
  risk_level: z.enum(['SAFE', 'MISLEADING', 'HIGH_RISK']),
});

export const aiAnalysisResponseSchema = z.object({
  overall_result: z.enum(['Fake', 'Real']),
  overall_confidence: z.number().min(0).max(100),
  explanation: z.string().default(''),
  bias: aiBiasSchema,
  claims: z.array(aiClaimSchema).default([]),
  sentence_analysis: z.array(aiSentenceSchema).default([]),
});

// Phase 1: EvidenceLens Input Processing & Claim Extraction Schemas
export const supportedLanguageSchema = z.enum(['en', 'hi', 'hinglish']);

const isoDateOnlyRegex = /^\d{4}-\d{2}-\d{2}$/;

export const extractedClaimSchema = z.object({
  claim_id: z.string().trim().min(1),
  original_text: z.string().trim().min(1),
  normalized_english: z.string().trim().min(1),
  language: supportedLanguageSchema,
  entities: z.array(z.string().trim().min(1)).default([]),
  input_timestamp: z.string().trim().min(1),
  claim_date: z.string().regex(isoDateOnlyRegex).nullable().default(null),
  event_date: z.string().regex(isoDateOnlyRegex).nullable().default(null),
  reference_period: z.string().trim().min(1).nullable().default(null),
  location: z.string().trim().min(1).nullable().default(null),
  is_verifiable: z.boolean(),
  non_verifiable_reason: z.string().trim().min(1).nullable().default(null),
});

export const claimExtractionOutputSchema = z.object({
  input_language: supportedLanguageSchema,
  has_verifiable_claims: z.boolean(),
  claims: z.array(extractedClaimSchema),
});

export const extractClaimsRequestSchema = z
  .object({
    text: z.string().trim().min(1).optional(),
    url: z
      .string()
      .trim()
      .url('Please provide a valid URL (including http/https).')
      .optional(),
    input_timestamp: z.string().trim().min(1).optional(),
  })
  .refine((data) => Boolean(data.text || data.url), {
    message: 'Provide either text or url for claim extraction.',
  });

export const ocrRequestSchema = z.object({
  imageBase64: z
    .string({ required_error: 'Image data is required for OCR.' })
    .trim()
    .min(1, 'Image data is required for OCR.'),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/jpg', 'image/webp'], {
    errorMap: () => ({
      message: 'Unsupported image format. Use PNG, JPEG, or WEBP.',
    }),
  }),
});

export const verifyRequestSchema = z
  .object({
    text: z.string().trim().min(1).optional(),
    url: z
      .string()
      .trim()
      .url('Please provide a valid URL (including http/https).')
      .optional(),
    input_type: z.enum(['text', 'url', 'screenshot']).optional(),
    input_timestamp: z.string().trim().min(1).optional(),
    confirmed_claims: z.array(extractedClaimSchema).min(1).max(5).optional(),
    article_metadata: z
      .object({
        title: z.string().nullable().optional(),
        siteName: z.string().nullable().optional(),
        author: z.string().nullable().optional(),
        publishedTime: z.string().nullable().optional(),
        domain: z.string().nullable().optional(),
      })
      .nullable()
      .optional(),
  })
  .refine(
    (data) => Boolean(data.text || data.url || data.confirmed_claims?.length),
    {
      message: 'Provide text, url, or confirmed_claims for verification.',
    }
  );
