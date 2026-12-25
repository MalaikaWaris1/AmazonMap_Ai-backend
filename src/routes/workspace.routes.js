import { Router } from "express";
import {
    getMyWorkspaces,
    createWorkspace,
    inviteMemberByEmail,
    joinWorkspace,
    deleteWorkspace
} from "../controllers/workspace.controller.js";
import { verifyJWT } from "../middleware/auth.middleware.js";

const router = Router();

// All workspace endpoints require an authenticated user
router.route("/").get(verifyJWT, getMyWorkspaces);
router.route("/create").post(verifyJWT, createWorkspace);
router.route("/invite").post(verifyJWT, inviteMemberByEmail);
router.route("/join/:slug").get(verifyJWT, joinWorkspace);
router.delete("/:workspaceId", verifyJWT, deleteWorkspace);

export default router;