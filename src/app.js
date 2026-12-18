import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";

const app = express();

app.use(cors({ origin: process.env.CORS_ORIGIN, credentials: true }));
app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: true, limit: "16kb" }));
app.use(cookieParser()); // Cookies read karne ke liye

// Routes Import
import authRouter from "./routes/auth.routes.js";
import workspaceRouter from "./routes/workspace.routes.js";
import shopifyRouter from "./routes/shopify.routes.js";
import amazonRouter from "./routes/amazon.routes.js";
import dataCleaningRouter from "./routes/dataCleaning.routes.js";
import ruleTransformRoutes from "./routes/ruleTransform.routes.js";
import validationRoutes from "./routes/validation.routes.js";
import sellerReviewRoutes from "./routes/sellerReview.routes.js";
import amazonListingRoutes from "./routes/amazonListing.routes.js";

// Routes Declaration
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/workspaces", workspaceRouter);
// Baqi routes ke sath isko add karein
app.use("/api/v1/shopify", shopifyRouter);
app.use("/api/v1/amazon", amazonRouter);
app.use("/api/v1/data-cleaning", dataCleaningRouter);
app.use("/api/v1/rule-transform", ruleTransformRoutes);
app.use("/api/v1/validation", validationRoutes);
app.use("/api/v1/seller-review", sellerReviewRoutes);
app.use("/api/v1/amazon-listings", amazonListingRoutes);

export { app };