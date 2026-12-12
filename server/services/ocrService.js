import { z } from 'zod';
import { supportedLanguageSchema } from '../validation/schemas.js';
import { extractTextFromImage } from './llmClient.js';
import { normalizeLanguageCode } from './claimExtractorService.js';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

const ocrOutputSchema = z.object({
  extracted_text: z.string(),
  detected_language: supportedLanguageSchema,
  has_text: z.boolean(),
});

export function normalizeBase64Image(imageBase64) {
  if (typeof imageBase64 !== 'string' || !imageBase64.trim()) {
    const error = new Error('Image data is required for OCR.');
    error.statusCode = 400;
    throw error;
  }

  const stripped = imageBase64
    .trim()
    .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');

  if (!/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
    const error = new Error('Invalid base64 image encoding.');
    error.statusCode = 400;
    throw error;
  }

  const buffer = Buffer.from(stripped, 'base64');
  if (buffer.length === 0) {
    const error = new Error('Uploaded image is empty.');
    error.statusCode = 400;
    throw error;
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    const error = new Error('Image exceeds the 5 MB size limit.');
    error.statusCode = 400;
    throw error;
  }

  return stripped.replace(/\s+/g, '');
}

const OCR_SYSTEM_PROMPT = `You are a strict OCR transcription engine for EvidenceLens.
Extract ONLY the text visibly present in the screenshot or image (social media post, WhatsApp forward, news graphic, or headline).
Rules:
1. Transcribe verbatim in the original script (English, Hindi Devanagari, or Hinglish).
2. Do NOT translate, summarize, interpret, or invent missing/illegible text.
3. Ignore purely decorative UI chrome (battery icons, status bars) when possible, focusing on the post/article content.
4. Detect the dominant language: "en", "hi", or "hinglish".

Return STRICT JSON ONLY:
{
  "extracted_text": "verbatim text or empty string if unreadable",
  "detected_language": "en" | "hi" | "hinglish",
  "has_text": true | false
}`;

export async function extractTextFromScreenshot({
  imageBase64,
  mimeType,
  llmOcr = extractTextFromImage,
}) {
  const normalizedBase64 = normalizeBase64Image(imageBase64);
  const normalizedMime = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;

  const rawPayload = await llmOcr({
    base64Data: normalizedBase64,
    mimeType: normalizedMime,
    systemPrompt: OCR_SYSTEM_PROMPT,
    userPrompt:
      'Transcribe all visible claim/post text from this screenshot verbatim.',
  });

  if (!rawPayload || typeof rawPayload !== 'object') {
    const error = new Error('OCR service returned malformed output.');
    error.statusCode = 502;
    throw error;
  }

  const extractedText =
    typeof rawPayload.extracted_text === 'string'
      ? rawPayload.extracted_text.trim()
      : '';
  const hasText = Boolean(rawPayload.has_text && extractedText.length > 0);
  const detectedLanguage = normalizeLanguageCode(
    rawPayload.detected_language,
    extractedText
  );

  const parsed = ocrOutputSchema.safeParse({
    extracted_text: extractedText,
    detected_language: detectedLanguage,
    has_text: hasText,
  });

  if (!parsed.success) {
    const error = new Error('OCR output failed schema validation.');
    error.statusCode = 502;
    throw error;
  }

  return {
    ...parsed.data,
    requires_user_confirmation: true,
  };
}
