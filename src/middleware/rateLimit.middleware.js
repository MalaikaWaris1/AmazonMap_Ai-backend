export const createRateLimiter = ({
  windowMs = 15 * 60 * 1000,
  max = 10,
  message = "Too many attempts. Please try again later.",
} = {}) => {
  const hits = new Map();

  // Expired entries clean karte raho; unref() taake shutdown hang na ho
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (now >= entry.resetAt) hits.delete(key);
    }
  }, windowMs);

  if (typeof cleanupTimer.unref === "function") {
    cleanupTimer.unref();
  }

  return (req, res, next) => {
    const now = Date.now();
    const key = String(req.ip || req.socket?.remoteAddress || "unknown");

    // Safety cap agar bohot zyada unique keys aa jayein
    if (hits.size > 5000) {
      for (const [k, entry] of hits) {
        if (now >= entry.resetAt) hits.delete(k);
      }
    }

    const entry = hits.get(key);
    if (!entry || now >= entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (entry.count >= max) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((entry.resetAt - now) / 1000)
      );
      res.set("Retry-After", String(retryAfterSec));
      return res.status(429).json({
        error: message,
        code: "RATE_LIMITED",
      });
    }

    entry.count += 1;
    return next();
  };
};