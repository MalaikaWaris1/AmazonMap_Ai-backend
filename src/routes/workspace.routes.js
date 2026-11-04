import { Router } from "express";
import { createWorkspace, inviteMemberByEmail, joinWorkspace } from "../controllers/workspace.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js"; 

const router = Router();

// Secure route setup (User logged in status checks)
router.route("/create").post(verifyJWT, createWorkspace);
router.route("/invite").post(verifyJWT, inviteMemberByEmail);
router.route("/join/:slug").get(verifyJWT, joinWorkspace); // Isme verification token pass hota hai queries mein

export default router;