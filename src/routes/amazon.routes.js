import { Router } from "express";
import { verifyJWT } from "../middleware/auth.middleware.js"; // Match exact path/name in workspace.routes.js
import {
    connectAmazonSandbox,
    getAmazonStatus,
    disconnectAmazonStore,
} from "../controllers/amazon.controller.js";

const router = Router();

router.use(verifyJWT);
router.route("/connect").post(connectAmazonSandbox);
router.route("/status").get(getAmazonStatus);
router.route("/disconnect").delete(disconnectAmazonStore);

export default router;