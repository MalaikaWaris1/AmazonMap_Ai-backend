import express from "express";
import { verifyJWT } from "../middleware/auth.middleware.js"; // confirm exact filename in src/middleware/
import {
  createSupportTicket,
  listSupportTickets,
} from "../controllers/support.controller.js";

const router = express.Router();

router.use(verifyJWT);

// POST /api/v1/support/tickets
router.post("/tickets", createSupportTicket);

// GET /api/v1/support/tickets
router.get("/tickets", listSupportTickets);

export default router;