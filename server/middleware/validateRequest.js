export function validateRequest({ body, params, query } = {}) {
  return (req, res, next) => {
    try {
      if (body) {
        const parsed = body.safeParse(req.body);
        if (!parsed.success) {
          const error = new Error(parsed.error.issues[0]?.message || 'Invalid request body.');
          error.statusCode = 400;
          throw error;
        }
        req.body = parsed.data;
      }

      if (params) {
        const parsed = params.safeParse(req.params);
        if (!parsed.success) {
          const error = new Error(parsed.error.issues[0]?.message || 'Invalid URL parameters.');
          error.statusCode = 400;
          throw error;
        }
        req.validatedParams = parsed.data;
      }

      if (query) {
        const parsed = query.safeParse(req.query);
        if (!parsed.success) {
          const error = new Error(parsed.error.issues[0]?.message || 'Invalid query parameters.');
          error.statusCode = 400;
          throw error;
        }
        req.query = parsed.data;
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}
