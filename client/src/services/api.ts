import axios, { AxiosError } from 'axios';
import type {
  AnalyticsData,
  ArticleDetails,
  ArticleMetadata,
  ExtractClaimsResponse,
  ExtractedClaim,
  HistoryItem,
  OcrResponse,
  SourceComparisonResult,
  SourceSummaryItem,
  VerificationReport,
} from '../types';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

interface ApiErrorPayload {
  message?: string;
  error?: string;
}

function getErrorMessage(error: unknown): string {
  const axiosError = error as AxiosError<ApiErrorPayload>;
  if (axiosError.response?.data?.message) return axiosError.response.data.message;
  if (axiosError.response?.data?.error) return axiosError.response.data.error;
  if (axiosError.message) return axiosError.message;
  if (axiosError.code === 'ERR_NETWORK') {
    return 'Unable to connect. Please check if the server is running.';
  }
  return 'Something went wrong. Please try again.';
}

export const extractClaimsFromInput = async (payload: {
  text?: string;
  url?: string;
  input_timestamp?: string;
}): Promise<ExtractClaimsResponse> => {
  try {
    const response = await api.post<ExtractClaimsResponse>('/extract-claims', payload);
    return response.data;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const extractOcrText = async (payload: {
  imageBase64: string;
  mimeType: string;
}): Promise<OcrResponse> => {
  try {
    const response = await api.post<OcrResponse>('/ocr', payload);
    return response.data;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const verifyClaims = async (payload: {
  text?: string;
  url?: string;
  input_type?: 'text' | 'url' | 'screenshot';
  input_timestamp?: string;
  confirmed_claims?: ExtractedClaim[];
  article_metadata?: ArticleMetadata | null;
}): Promise<VerificationReport> => {
  try {
    const response = await api.post<VerificationReport>('/verify', payload);
    return response.data;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const getHistory = async (): Promise<HistoryItem[]> => {
  try {
    const response = await api.get<
      HistoryItem[] | { history?: HistoryItem[]; data?: HistoryItem[] }
    >('/history');
    const data = response.data;
    if (Array.isArray(data)) return data;
    if (data?.history) return data.history;
    if (data?.data) return data.data;
    return [];
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const getArticleDetails = async (articleId: number): Promise<ArticleDetails> => {
  try {
    const response = await api.get<ArticleDetails>(`/article/${articleId}`);
    return response.data;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const getAnalytics = async (): Promise<AnalyticsData> => {
  try {
    const response = await api.get<AnalyticsData>('/analytics');
    return response.data;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const clearHistory = async (): Promise<{ message: string; deleted_count: number }> => {
  try {
    const response = await api.delete<{ message: string; deleted_count: number }>('/history');
    return response.data;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const deleteArticle = async (
  articleId: number
): Promise<{ message: string; deleted_id: string }> => {
  try {
    const response = await api.delete<{ message: string; deleted_id: string }>(
      `/history/${articleId}`
    );
    return response.data;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const getSourcesSummary = async (): Promise<SourceSummaryItem[]> => {
  try {
    const response = await api.get<{ sources: SourceSummaryItem[] }>('/sources');
    return response.data.sources || [];
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export const compareSources = async (urls: string[]): Promise<SourceComparisonResult> => {
  try {
    const response = await api.post<SourceComparisonResult>('/compare-sources', {
      urls,
    });
    return response.data;
  } catch (error) {
    throw new Error(getErrorMessage(error));
  }
};

export default api;
