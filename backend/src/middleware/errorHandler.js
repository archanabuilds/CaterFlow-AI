import { isTransientDatabaseError } from '../config/db.js';

export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    status: 'error',
    code: 'NOT_FOUND',
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(err, _req, res, _next) {
  let statusCode = err.statusCode || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.message || 'Internal server error';
  const details = err.details;

  if (err?.name === 'PrismaClientKnownRequestError') {
    if (err.code === 'P2002') {
      statusCode = 409;
      code = 'DUPLICATE_KEY';
      const target = Array.isArray(err.meta?.target)
        ? err.meta.target.join(', ')
        : err.meta?.target || '';
      message = target ? `Duplicate value for ${target}` : 'Duplicate record already exists';
    } else if (err.code === 'P2003') {
      statusCode = 400;
      code = 'INVALID_REFERENCE';
      message = 'Referenced record does not exist';
    } else if (err.code === 'P2023') {
      statusCode = 400;
      code = 'INVALID_ID';
      message = 'Invalid identifier format';
    } else if (err.code === 'P2025') {
      statusCode = 404;
      code = 'NOT_FOUND';
      message = 'Requested record not found';
    } else if (isTransientDatabaseError(err)) {
      statusCode = 503;
      code = 'DATABASE_UNAVAILABLE';
      message = 'Database connection was interrupted. Please try again.';
    }
  } else if (err?.name === 'PrismaClientValidationError') {
    statusCode = 400;
    code = 'DATABASE_VALIDATION_ERROR';
    message = 'Invalid database query or payload';
  } else if (err?.name === 'PrismaClientInitializationError' || isTransientDatabaseError(err)) {
    statusCode = 503;
    code = 'DATABASE_UNAVAILABLE';
    message = 'Database service is unavailable. Check connection settings.';
  } else if (statusCode >= 500 && !err.isOperational) {
    message = 'Unexpected server error';
  }

  // Never leak secrets or API keys in error responses
  const safeMessage = String(message).replace(/gsk_[a-zA-Z0-9_-]+/g, 'gsk_***');

  res.status(statusCode).json({
    success: false,
    status: 'error',
    code,
    message: safeMessage,
    ...(details ? { details } : {}),
  });
}
