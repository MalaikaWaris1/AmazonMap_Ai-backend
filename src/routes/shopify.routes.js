import { Router } from "express";
import { verifyJWT } from "../middleware/auth.middleware.js";
import {
  createShopifyAuthUrl,
  callbackShopify,
  getShopifyStatus,
  disconnectShopifyStore,
} from "../controllers/shopify.controller.js";
import {
  fetchShopifyProducts,
  getImportedCatalog,
  importSelectedProducts,
} from "../controllers/shopifyImport.controller.js";

const router = Router();

// Public callback verified via Shopify HMAC + signed state token
router.route("/callback").get(callbackShopify);

// Protected workspace routes
router.use(verifyJWT);
router.route("/auth-url").post(createShopifyAuthUrl);
router.route("/status").get(getShopifyStatus);
router.route("/disconnect").delete(disconnectShopifyStore);
router.route("/display-products").get(fetchShopifyProducts);
router.route("/imported-products").get(getImportedCatalog);
router.route("/start-import").post(importSelectedProducts);

export default router;