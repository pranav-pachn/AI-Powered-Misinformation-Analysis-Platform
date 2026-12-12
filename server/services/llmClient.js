import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenerativeAI } from '@google/generative-ai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const MAX_RETRIES = 3;
const INITIAL_DELAY_MS = 1000;
const BACKOFF_MULTIPLIER = 2;

export function parseApiKeys(...values) {
  return values
    .filter(Boolean)
    .flatMap((value) => String(value).split(','))
    .map((key) => key.trim())
    .filter((key) => key.length > 0);
}

function resolveModelName(envValue, defaultValue) {
  if (typeof envValue !== 'string') return defaultValue;
  const trimmed = envValue.trim();
  if (!trimmed || trimmed.startsWith('your_')) return defaultValue;
  return trimmed;
}

export function getProviderConfig() {
  return {
    geminiApiKeys: parseApiKeys(
      process.env.GEMINI_API_KEYS,
      process.env.GEMINI_API_KEY,
      process.env.GOOGLE_API_KEY
    ),
    openRouterApiKeys: parseApiKeys(
      process.env.OPENROUTER_API_KEYS,
      process.env.OPENROUTER_API_KEY
    ),
    groqApiKeys: parseApiKeys(process.env.GROQ_API_KEYS, process.env.GROQ_API_KEY),
    geminiModel: resolveModelName(process.env.GEMINI_MODEL, 'gemini-2.5-flash'),
    geminiFallbackModel: resolveModelName(
      process.env.GEMINI_FALLBACK_MODEL,
      'gemini-flash-latest'
    ),
    openRouterModel:
      process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct',
    openRouterFallbackModel:
      process.env.OPENROUTER_FALLBACK_MODEL ||
      'meta-llama/llama-3.3-70b-instruct:free',
    groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    groqFallbackModel: process.env.GROQ_FALLBACK_MODEL || 'openai/gpt-oss-120b',
    openRouterSiteUrl:
      process.env.OPENROUTER_SITE_URL ||
      process.env.CLIENT_URL ||
      'http://localhost:5173',
    openRouterAppName: process.env.OPENROUTER_APP_NAME || 'EvidenceLens',
  };
}

export function createUnavailableAiError() {
  const error = new Error(
    'AI service is not configured. Set GEMINI_API_KEY, OPENROUTER_API_KEY, or GROQ_API_KEY in server/.env.'
  );
  error.statusCode = 503;
  return error;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function retryWithBackoff(apiCall, operationName = 'LLM call') {
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await apiCall();
    } catch (err) {
      const isServiceUnavailable = err.status === 503 || err.status >= 500;
      const isRateLimit = err.status === 429;

      if ((isServiceUnavailable || isRateLimit) && attempt < MAX_RETRIES) {
        const delayMs =
          INITIAL_DELAY_MS * Math.pow(BACKOFF_MULTIPLIER, attempt - 1);
        console.warn(
          `${operationName} - Attempt ${attempt} failed (${err.status || 'unknown'}). Retrying in ${delayMs}ms...`
        );
        await sleep(delayMs);
        continue;
      }

      throw err;
    }
  }
}

function createHttpError(status, message, payload) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  error.payload = payload;
  return error;
}

async function parseErrorResponse(response) {
  const rawText = await response.text();

  try {
    const payload = JSON.parse(rawText);
    const message =
      payload?.error?.message ||
      payload?.message ||
      payload?.detail ||
      `Request failed with status ${response.status}`;
    return createHttpError(response.status, message, payload);
  } catch {
    return createHttpError(
      response.status,
      rawText || `Request failed with status ${response.status}`,
      null
    );
  }
}

function extractChatContent(payload) {
  if (typeof payload?.choices?.[0]?.message?.content === 'string') {
    return payload.choices[0].message.content;
  }

  if (Array.isArray(payload?.choices?.[0]?.message?.content)) {
    return payload.choices[0].message.content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('');
  }

  if (typeof payload?.choices?.[0]?.text === 'string') {
    return payload.choices[0].text;
  }

  return '';
}

function shouldTryNextKey(err) {
  return (
    err.status === 401 ||
    err.status === 402 ||
    err.status === 403 ||
    err.status === 429 ||
    err.status >= 500
  );
}

function shouldTryFallbackModel(err) {
  return (
    err.status === 404 ||
    err.status === 429 ||
    err.status === 502 ||
    err.status === 503 ||
    err.status >= 500
  );
}

async function callOpenRouterChat({
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  temperature,
  maxTokens,
  siteUrl,
  appName,
}) {
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': siteUrl,
      'X-Title': appName,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature,
      max_tokens: maxTokens,
    }),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return response.json();
}

async function callGroqChat({
  apiKey,
  model,
  systemPrompt,
  userPrompt,
  temperature,
  maxTokens,
}) {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature,
      max_tokens: maxTokens,
    }),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return response.json();
}

async function callProviderWithRotation({
  providerName,
  apiKeys,
  primaryModel,
  fallbackModel,
  callPrimary,
  callFallback,
  operationLabel,
}) {
  if (apiKeys.length === 0) {
    return null;
  }

  let lastError = null;

  for (let keyIndex = 0; keyIndex < apiKeys.length; keyIndex++) {
    const apiKey = apiKeys[keyIndex];

    try {
      console.log(
        `${operationLabel} - Using ${providerName} key ${keyIndex + 1}/${apiKeys.length} with model ${primaryModel}`
      );

      return await retryWithBackoff(
        () => callPrimary(apiKey),
        `${operationLabel} (${providerName} primary)`
      );
    } catch (primaryErr) {
      lastError = primaryErr;

      if (fallbackModel && shouldTryFallbackModel(primaryErr)) {
        try {
          console.warn(
            `${operationLabel} - ${providerName} primary model failed (${primaryErr.status || 'unknown'}), trying fallback model ${fallbackModel}`
          );

          return await retryWithBackoff(
            () => callFallback(apiKey),
            `${operationLabel} (${providerName} fallback)`
          );
        } catch (fallbackErr) {
          lastError = fallbackErr;
        }
      }

      if (shouldTryNextKey(lastError) && keyIndex < apiKeys.length - 1) {
        console.warn(
          `${operationLabel} - ${providerName} key ${keyIndex + 1} failed (${lastError.status || 'unknown'}), trying next key...`
        );
        continue;
      }

      throw lastError;
    }
  }

  throw lastError || new Error(`${providerName} request failed.`);
}

async function callGeminiWithRotation({
  geminiApiKeys,
  modelName,
  systemPrompt,
  partsOrPrompt,
  temperature,
  expectJson,
  operationLabel,
}) {
  if (geminiApiKeys.length === 0) {
    return null;
  }

  let lastError = null;

  for (let keyIndex = 0; keyIndex < geminiApiKeys.length; keyIndex++) {
    const genAI = new GoogleGenerativeAI(geminiApiKeys[keyIndex]);
    const generationConfig = {
      temperature,
      ...(expectJson ? { responseMimeType: 'application/json' } : {}),
    };

    const model = genAI.getGenerativeModel({
      model: modelName,
      ...(systemPrompt ? { systemInstruction: systemPrompt } : {}),
      generationConfig,
    });

    try {
      console.log(
        `${operationLabel} - Using Gemini key ${keyIndex + 1}/${geminiApiKeys.length} with model ${modelName}`
      );
      return await retryWithBackoff(
        () => model.generateContent(partsOrPrompt),
        `${operationLabel} (Gemini ${modelName})`
      );
    } catch (err) {
      lastError = err;
      if (shouldTryNextKey(err) && keyIndex < geminiApiKeys.length - 1) {
        console.warn(
          `${operationLabel} - Gemini key ${keyIndex + 1} failed (${err.status || 'unknown'}), trying next key...`
        );
        continue;
      }
      throw err;
    }
  }

  throw lastError || new Error('Gemini request failed.');
}

async function tryGemini({
  config,
  systemPrompt,
  partsOrPrompt,
  temperature,
  expectJson,
  operationLabel,
}) {
  if (config.geminiApiKeys.length === 0) {
    return null;
  }

  try {
    const primaryRes = await callGeminiWithRotation({
      geminiApiKeys: config.geminiApiKeys,
      modelName: config.geminiModel,
      systemPrompt,
      partsOrPrompt,
      temperature,
      expectJson,
      operationLabel,
    });
    return primaryRes?.response?.text?.() || '';
  } catch (primaryErr) {
    const canTryFallback =
      primaryErr.status === 404 ||
      primaryErr.status === 429 ||
      primaryErr.status === 503 ||
      primaryErr.message?.includes('Service Unavailable');

    if (canTryFallback && config.geminiFallbackModel) {
      const fallbackRes = await callGeminiWithRotation({
        geminiApiKeys: config.geminiApiKeys,
        modelName: config.geminiFallbackModel,
        systemPrompt,
        partsOrPrompt,
        temperature,
        expectJson,
        operationLabel,
      });
      return fallbackRes?.response?.text?.() || '';
    }

    throw primaryErr;
  }
}

export function extractJson(text) {
  if (!text || typeof text !== 'string') return null;

  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        // fall through to brace matching
      }
    }

    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;

    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

export function normalizeProviderError(err) {
  let errorMessage =
    err.message || 'Failed to complete AI analysis. Please try again later.';
  let statusCode = err.statusCode || err.status || 502;

  if (err.status === 429) {
    errorMessage =
      'AI provider rate limit reached. Please try again in a few minutes or add additional API keys.';
    statusCode = 429;
  }

  if (
    err.status === 404 &&
    (err.message?.includes('not found for API version') ||
      err.message?.toLowerCase().includes('model'))
  ) {
    errorMessage =
      'The configured AI model is not supported by the current provider. Update GEMINI_MODEL, OPENROUTER_MODEL, or GROQ_MODEL.';
    statusCode = 502;
  }

  const error = new Error(errorMessage);
  error.statusCode = statusCode;
  return error;
}

export async function generateStructuredJson({
  systemPrompt,
  userPrompt,
  temperature = 0.1,
  maxTokens = 2200,
  operationLabel = 'EvidenceLens LLM',
}) {
  const config = getProviderConfig();
  const hasAiProvider =
    config.geminiApiKeys.length > 0 ||
    config.openRouterApiKeys.length > 0 ||
    config.groqApiKeys.length > 0;

  if (!hasAiProvider) {
    throw createUnavailableAiError();
  }

  try {
    let rawContent = '';
    let lastError = null;

    if (config.geminiApiKeys.length > 0) {
      try {
        rawContent = await tryGemini({
          config,
          systemPrompt,
          partsOrPrompt: userPrompt,
          temperature,
          expectJson: true,
          operationLabel,
        });
      } catch (geminiErr) {
        lastError = geminiErr;
        console.warn(`${operationLabel} - Gemini failed, falling back:`, geminiErr.message);
      }
    }

    if (!rawContent && config.openRouterApiKeys.length > 0) {
      try {
        const response = await callProviderWithRotation({
          providerName: 'OpenRouter',
          apiKeys: config.openRouterApiKeys,
          primaryModel: config.openRouterModel,
          fallbackModel: config.openRouterFallbackModel,
          callPrimary: (apiKey) =>
            callOpenRouterChat({
              apiKey,
              model: config.openRouterModel,
              systemPrompt,
              userPrompt,
              temperature,
              maxTokens,
              siteUrl: config.openRouterSiteUrl,
              appName: config.openRouterAppName,
            }),
          callFallback: (apiKey) =>
            callOpenRouterChat({
              apiKey,
              model: config.openRouterFallbackModel,
              systemPrompt,
              userPrompt,
              temperature,
              maxTokens,
              siteUrl: config.openRouterSiteUrl,
              appName: config.openRouterAppName,
            }),
          operationLabel,
        });

        if (response) {
          rawContent = extractChatContent(response);
        }
      } catch (openRouterErr) {
        lastError = openRouterErr;
        console.warn(`${operationLabel} - OpenRouter failed, falling back:`, openRouterErr.message);
      }
    }

    if (!rawContent && config.groqApiKeys.length > 0) {
      try {
        const response = await callProviderWithRotation({
          providerName: 'Groq',
          apiKeys: config.groqApiKeys,
          primaryModel: config.groqModel,
          fallbackModel: config.groqFallbackModel,
          callPrimary: (apiKey) =>
            callGroqChat({
              apiKey,
              model: config.groqModel,
              systemPrompt,
              userPrompt,
              temperature,
              maxTokens,
            }),
          callFallback: (apiKey) =>
            callGroqChat({
              apiKey,
              model: config.groqFallbackModel,
              systemPrompt,
              userPrompt,
              temperature,
              maxTokens,
            }),
          operationLabel,
        });

        if (response) {
          rawContent = extractChatContent(response);
        }
      } catch (groqErr) {
        lastError = groqErr;
        console.warn(`${operationLabel} - Groq failed:`, groqErr.message);
      }
    }

    if (!rawContent && lastError) {
      throw lastError;
    }

    const parsed = extractJson(rawContent);
    if (!parsed || typeof parsed !== 'object') {
      const error = new Error('LLM response was not valid JSON.');
      error.statusCode = 502;
      throw error;
    }

    return parsed;
  } catch (err) {
    if (err.statusCode === 502 || err.statusCode === 503) {
      throw err;
    }
    throw normalizeProviderError(err);
  }
}

export async function extractTextFromImage({
  base64Data,
  mimeType,
  systemPrompt,
  userPrompt,
}) {
  const config = getProviderConfig();

  if (config.geminiApiKeys.length === 0) {
    const error = new Error(
      'Screenshot OCR requires GEMINI_API_KEY to be configured in server/.env.'
    );
    error.statusCode = 503;
    throw error;
  }

  try {
    const rawContent = await tryGemini({
      config,
      systemPrompt,
      partsOrPrompt: [
        { text: userPrompt },
        {
          inlineData: {
            data: base64Data,
            mimeType,
          },
        },
      ],
      temperature: 0,
      expectJson: true,
      operationLabel: 'EvidenceLens OCR',
    });

    const parsed = extractJson(rawContent);
    if (!parsed || typeof parsed !== 'object') {
      const error = new Error('OCR response was not valid JSON.');
      error.statusCode = 502;
      throw error;
    }

    return parsed;
  } catch (err) {
    if (err.statusCode === 502 || err.statusCode === 503) {
      throw err;
    }
    throw normalizeProviderError(err);
  }
}
