export function requestLogger(req, res, next) {
  if (process.env.NODE_ENV === 'test') {
    return next();
  }
  const start = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - start;
    console.log(`${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`);
  });
  return next();
}
