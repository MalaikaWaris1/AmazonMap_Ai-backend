import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

// Routes Import
import authRouter from "./routes/auth.routes.js";
import workspaceRouter from "./routes/workspace.routes.js";
import shopifyRouter from "./routes/shopify.routes.js";
import amazonRouter from "./routes/amazon.routes.js";
import dataCleaningRouter from "./routes/dataCleaning.routes.js";
import aiMappingRouter from "./routes/aiMapping.routes.js";
import ruleTransformRoutes from "./routes/ruleTransform.routes.js";
import prepareRouter from "./routes/prepare.routes.js";
import validationRoutes from "./routes/validation.routes.js";
import sellerReviewRoutes from "./routes/sellerReview.routes.js";
import amazonListingRoutes from "./routes/amazonListing.routes.js";
import supportRoutes from "./routes/supportRoutes.js"; // agar file ka naam supportRoutes.js hai to path match kar lena

const app = express();

const allowedOrigins = (process.env.CORS_ORIGIN || "")
  .split(",")
  .map((s) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const isProd = process.env.NODE_ENV === "production";

if (isProd && (allowedOrigins.length === 0 || allowedOrigins.includes("*"))) {
  throw new Error(
    "CORS_ORIGIN must be explicitly set (no wildcard) in production."
  );
}

if (allowedOrigins.length === 0) {
  console.warn(
    "[CORS] CORS_ORIGIN is empty — allowing origins in non-production mode."
  );
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/+$/, "");

      if (allowedOrigins.length === 0 && !isProd) {
        return callback(null, true);
      }

      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }

      const err = new Error("Origin not allowed by CORS.");
      err.statusCode = 403;
      err.code = "CORS_NOT_ALLOWED";
      return callback(err);
    },
    credentials: true,
  })
);
app.use(express.json({ limit: "256kb" }));
app.use(express.urlencoded({ extended: true, limit: "256kb" }));
app.use(cookieParser());

// Routes Declaration
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/workspaces", workspaceRouter);
app.use("/api/v1/shopify", shopifyRouter);
app.use("/api/v1/amazon", amazonRouter);
app.use("/api/v1/data-cleaning", dataCleaningRouter);
app.use("/api/v1/ai-mapping", aiMappingRouter);
app.use("/api/v1/rule-transform", ruleTransformRoutes);
app.use("/api/v1/prepare", prepareRouter);
app.use("/api/v1/validation", validationRoutes);
app.use("/api/v1/seller-review", sellerReviewRoutes);
app.use("/api/v1/amazon-listings", amazonListingRoutes);
app.use("/api/v1/support", supportRoutes);

// Clean JSON 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: "Requested endpoint was not found.",
    code: "NOT_FOUND",
  });
});

// Clean global JSON error handler (never leaks stack traces or HTML <pre> to frontend)
app.use((err, req, res, _next) => {
  const status =
    Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : Number.isInteger(err?.status) && err.status >= 400 && err.status < 600
      ? err.status
      : 500;

  if (status >= 500) {
    console.error("Unhandled server error:", {
      method: req.method,
      path: req.originalUrl,
      message: err?.message,
    });
  }

  res.status(status).json({
    error: status >= 500 ? "Something went wrong on the server." : err.message,
    code: err?.code || (status >= 500 ? "INTERNAL_ERROR" : "REQUEST_ERROR"),
  });
});

export { app };