import { Router } from 'express';
import {
  getHistory,
  predictNews,
  predictNewsFromUrl,
  getArticleWithClaims,
  getAnalytics,
  clearHistory,
  deleteArticle,
  getSourcesComparison,
  compareSources,
  extractClaimsFromInput,
  extractTextOcr,
  verifyEvidence,
} from '../controllers/newsController.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  predictTextSchema,
  predictUrlSchema,
  articleIdParamSchema,
  compareSourcesSchema,
  extractClaimsRequestSchema,
  ocrRequestSchema,
  verifyRequestSchema,
} from '../validation/schemas.js';

const router = Router();

router.post('/verify', validateRequest({ body: verifyRequestSchema }), verifyEvidence);
router.post('/predict', validateRequest({ body: predictTextSchema }), predictNews);
router.post('/predict-url', validateRequest({ body: predictUrlSchema }), predictNewsFromUrl);
router.get('/history', getHistory);
router.delete('/history', clearHistory);
router.delete(
  '/history/:articleId',
  validateRequest({ params: articleIdParamSchema }),
  deleteArticle
);
router.get(
  '/article/:articleId',
  validateRequest({ params: articleIdParamSchema }),
  getArticleWithClaims
);
router.get('/analytics', getAnalytics);
router.get('/sources', getSourcesComparison);
router.post(
  '/compare-sources',
  validateRequest({ body: compareSourcesSchema }),
  compareSources
);
router.post(
  '/extract-claims',
  validateRequest({ body: extractClaimsRequestSchema }),
  extractClaimsFromInput
);
router.post(
  '/ocr',
  validateRequest({ body: ocrRequestSchema }),
  extractTextOcr
);

export default router;
