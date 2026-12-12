import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractTextFromScreenshot,
  normalizeBase64Image,
} from '../services/ocrService.js';
import { ocrRequestSchema } from '../validation/schemas.js';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('normalizeBase64Image strips data URI prefix and validates encoding', () => {
  const stripped = normalizeBase64Image(`data:image/png;base64,${TINY_PNG_BASE64}`);
  assert.equal(stripped, TINY_PNG_BASE64);

  assert.throws(
    () => normalizeBase64Image('not!valid@base64#'),
    (err) => err.statusCode === 400
  );
});

test('extractTextFromScreenshot returns verbatim text and requires user confirmation', async () => {
  const mockOcr = async () => ({
    extracted_text: 'Kal se RBI ne ₹500 ke notes band kar diye hain',
    detected_language: 'hinglish',
    has_text: true,
  });

  const result = await extractTextFromScreenshot({
    imageBase64: TINY_PNG_BASE64,
    mimeType: 'image/png',
    llmOcr: mockOcr,
  });

  assert.equal(result.extracted_text, 'Kal se RBI ne ₹500 ke notes band kar diye hain');
  assert.equal(result.detected_language, 'hinglish');
  assert.equal(result.has_text, true);
  assert.equal(result.requires_user_confirmation, true);
});

test('extractTextFromScreenshot rejects malformed OCR responses with 502', async () => {
  await assert.rejects(
    () =>
      extractTextFromScreenshot({
        imageBase64: TINY_PNG_BASE64,
        mimeType: 'image/jpeg',
        llmOcr: async () => null,
      }),
    (err) => err.statusCode === 502
  );
});

test('ocrRequestSchema validates supported image mime types', () => {
  assert.equal(
    ocrRequestSchema.safeParse({ imageBase64: TINY_PNG_BASE64, mimeType: 'image/png' }).success,
    true
  );
  assert.equal(
    ocrRequestSchema.safeParse({ imageBase64: TINY_PNG_BASE64, mimeType: 'application/pdf' }).success,
    false
  );
});
