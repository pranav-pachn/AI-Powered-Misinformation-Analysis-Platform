import { useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { BiSearch, BiLinkAlt, BiImageAdd, BiCheck } from 'react-icons/bi';
import { extractOcrText } from '../services/api';

interface NewsInputProps {
  onExtractText: (text: string, inputType: 'text' | 'screenshot') => void | Promise<void>;
  onExtractUrl: (url: string) => void | Promise<void>;
  isLoading: boolean;
}

const MAX_CHARS = 15000;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

export default function NewsInput({
  onExtractText,
  onExtractUrl,
  isLoading,
}: NewsInputProps) {
  const [mode, setMode] = useState<'text' | 'url' | 'screenshot'>('text');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [ocrText, setOcrText] = useState('');
  const [ocrLanguage, setOcrLanguage] = useState<string | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [error, setError] = useState('');

  const handleTextChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const value = e.target.value;
    if (value.length <= MAX_CHARS) {
      setText(value);
      setError('');
    }
  };

  const handleUrlChange = (e: ChangeEvent<HTMLInputElement>) => {
    setUrl(e.target.value);
    setError('');
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setError('Unsupported image format. Please upload PNG, JPEG, or WEBP.');
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setError('Screenshot exceeds the 5 MB size limit.');
      return;
    }

    setError('');
    setOcrText('');
    setOcrLanguage(null);

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        setError('Unable to read image file.');
        return;
      }
      setImagePreview(dataUrl);

      try {
        setOcrLoading(true);
        const ocrRes = await extractOcrText({
          imageBase64: dataUrl,
          mimeType: file.type,
        });
        setOcrText(ocrRes.extracted_text || '');
        setOcrLanguage(ocrRes.detected_language);
        if (!ocrRes.has_text) {
          setError('No readable text detected in this screenshot. You can type or edit manually below.');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'OCR extraction failed.');
      } finally {
        setOcrLoading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = () => {
    if (mode === 'text') {
      if (!text.trim()) {
        setError('Please enter a claim, message, or article excerpt to investigate.');
        return;
      }
      if (text.trim().length < 15) {
        setError('Please provide at least 15 characters so atomic claims can be extracted.');
        return;
      }
      void onExtractText(text.trim(), 'text');
      return;
    }

    if (mode === 'screenshot') {
      if (!ocrText.trim()) {
        setError('Upload a screenshot and confirm or edit the extracted text first.');
        return;
      }
      void onExtractText(ocrText.trim(), 'screenshot');
      return;
    }

    if (!url.trim()) {
      setError('Please enter an article URL to investigate.');
      return;
    }

    const basicUrlPattern = /^https?:\/\/.+\..+/i;
    if (!basicUrlPattern.test(url.trim())) {
      setError('Invalid URL format. Must start with http:// or https:// and include a domain.');
      return;
    }

    void onExtractUrl(url.trim());
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (mode === 'text' && e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault();
      handleSubmit();
    }
    if (mode === 'url' && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
  };

  const busy = isLoading || ocrLoading;

  return (
    <div className="w-full max-w-3xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
        <div className="inline-flex items-center gap-1 p-1 bg-white/5 rounded-full border border-white/10">
          {[
            { id: 'text' as const, label: 'Text', icon: BiSearch },
            { id: 'url' as const, label: 'Article URL', icon: BiLinkAlt },
            { id: 'screenshot' as const, label: 'Screenshot OCR', icon: BiImageAdd },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                setError('');
              }}
              disabled={busy}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition-all ${
                mode === id
                  ? 'bg-primary text-white shadow-[0_0_15px_rgba(99,102,241,0.45)]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <Icon className="text-sm" />
              {label}
            </button>
          ))}
        </div>

        <span className="text-[11px] text-text/50">
          Supports English, Hindi (हिन्दी), and Hinglish
        </span>
      </div>

      {mode === 'text' && (
        <div className="relative">
          <textarea
            value={text}
            onChange={handleTextChange}
            onKeyDown={handleKeyDown}
            disabled={busy}
            placeholder="Paste a WhatsApp forward, social media claim, Hindi/Hinglish post, or news excerpt... (Ctrl+Enter to extract claims)"
            className="w-full h-44 p-4 pr-20 bg-background/50 border border-white/10 rounded-xl text-text placeholder-text/40 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary backdrop-blur-sm transition-all disabled:opacity-50 shadow-inner"
          />
          <div className="absolute bottom-3 right-3 text-xs text-text/50 font-medium bg-black/40 px-2 py-0.5 rounded">
            {text.length} / {MAX_CHARS}
          </div>
        </div>
      )}

      {mode === 'url' && (
        <input
          type="url"
          value={url}
          onChange={handleUrlChange}
          onKeyDown={handleKeyDown}
          disabled={busy}
          placeholder="Enter full article URL (https://...)"
          className="w-full p-4 bg-background/50 border border-white/10 rounded-xl text-text placeholder-text/40 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary backdrop-blur-sm transition-all disabled:opacity-50 shadow-inner"
        />
      )}

      {mode === 'screenshot' && (
        <div className="space-y-4">
          <label className="flex flex-col items-center justify-center w-full p-6 border-2 border-dashed border-white/15 hover:border-primary/50 rounded-xl bg-background/40 cursor-pointer transition-colors">
            <BiImageAdd className="text-3xl text-primary mb-2" />
            <span className="text-sm text-white/80 font-medium">
              {ocrLoading
                ? 'Extracting text from screenshot...'
                : 'Click to upload screenshot (PNG, JPEG, WEBP · max 5 MB)'}
            </span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => void handleImageUpload(e)}
              disabled={busy}
              className="hidden"
            />
          </label>

          {imagePreview && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
              <img
                src={imagePreview}
                alt="Uploaded screenshot preview"
                className="rounded-xl border border-white/10 max-h-48 w-full object-contain bg-black/30"
              />
              <div className="md:col-span-2 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-text/60">
                    Confirm / Edit OCR Text
                  </span>
                  {ocrLanguage && (
                    <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-primary/20 text-indigo-300">
                      Detected: {ocrLanguage}
                    </span>
                  )}
                </div>
                <textarea
                  value={ocrText}
                  onChange={(e) => setOcrText(e.target.value)}
                  disabled={busy}
                  rows={5}
                  placeholder="Extracted text will appear here for your confirmation..."
                  className="w-full p-3 bg-background/50 border border-white/10 rounded-xl text-sm text-text placeholder-text/40 focus:outline-none focus:border-primary"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="p-3 bg-danger/10 border border-danger/30 rounded-lg text-danger text-sm font-medium">
          {error}
        </div>
      )}

      <button
        type="button"
        onClick={handleSubmit}
        disabled={
          busy ||
          (mode === 'text'
            ? !text.trim()
            : mode === 'url'
              ? !url.trim()
              : !ocrText.trim())
        }
        className="w-full py-3.5 px-6 bg-primary hover:bg-primary/90 text-white font-semibold rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed shadow-[0_4px_20px_rgba(99,102,241,0.4)] text-sm sm:text-base"
      >
        {mode === 'screenshot' ? <BiCheck className="text-xl" /> : <BiSearch className="text-lg" />}
        <span>
          {ocrLoading
            ? 'Transcribing Screenshot...'
            : isLoading
              ? 'Extracting Atomic Claims...'
              : mode === 'screenshot'
                ? 'Confirm Text & Extract Claims'
                : mode === 'url'
                  ? 'Extract Article & Claims'
                  : 'Extract Claims for Verification'}
        </span>
      </button>

      <p className="text-xs text-text/40 text-center font-medium tracking-wide">
        Step 1 of 2: Decomposes input into atomic verifiable claims before retrieving live evidence.
      </p>
    </div>
  );
}
