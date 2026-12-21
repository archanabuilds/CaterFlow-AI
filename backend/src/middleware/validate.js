import { ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';

function formatZodError(error) {
  return error.errors.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

export function validateBody(schema) {
  return (req, _res, next) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        return next(new AppError('Validation failed', 400, 'VALIDATION_ERROR', formatZodError(error)));
      }
      return next(error);
    }
  };
}

export function validateQuery(schema) {
  return (req, _res, next) => {
    try {
      req.query = schema.parse(req.query);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        return next(
          new AppError('Invalid query parameters', 400, 'VALIDATION_ERROR', formatZodError(error))
        );
      }
      return next(error);
    }
  };
}
