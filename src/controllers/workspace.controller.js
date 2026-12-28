import crypto from "crypto";
import mongoose from "mongoose";
import { Workspace } from "../models/Workspace.js";
import { Store } from "../models/Store.js";
import { Product } from "../models/Product.js";
import { ImportLog } from "../models/ImportLog.js";
import { AmazonListing } from "../models/AmazonListing.js";
import { ValidationResult } from "../models/ValidationResult.js";
import { SellerReview } from "../models/SellerReview.js";
import { SubmissionJob } from "../models/SubmissionJob.js";
import { ListingStatusHistory } from "../models/ListingStatusHistory.js";
import { AmazonStore } from "../models/AmazonStore.js"; // confirm named vs default export
import { DataCleaningAudit } from "../models/DataCleaningAudit.js"; // confirm named vs default export
import SupportTicket from "../models/SupportTicket.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { sendEmail } from "../utils/sendEmail.js";

const SLUG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
const MAX_SLUG_LENGTH = 40;
const MAX_CREATE_RETRIES = 5;

const EMAIL_REGEX =
    /^[a-zA-Z0-9._%+-]+@(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,15}$/;

// Resolve clean frontend origin (handles trailing slashes and comma-separated CORS_ORIGIN)
const getFrontendBaseUrl = () =>
    (
        process.env.FRONTEND_URL ||
        process.env.CORS_ORIGIN?.split(",")[0] ||
        "http://localhost:5173"
    )
        .trim()
        .replace(/\/+$/, "");

const buildInviteLink = (slug, inviteToken) =>
    `${getFrontendBaseUrl()}/join/${slug}?token=${inviteToken}`;

const generateRandomCode = (length = 4) => {
    let code = "";
    for (let i = 0; i < length; i += 1) {
        code += SLUG_ALPHABET[crypto.randomInt(0, SLUG_ALPHABET.length)];
    }
    return code;
};

// Always append a random suffix so slugs remain unique and non-enumerable
const buildWorkspaceSlug = (name, codeLength = 4) => {
    const normalizedBase = name
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

    const maxBaseLength = MAX_SLUG_LENGTH - codeLength - 1; // Reserve space for "-" + code
    const safeBase =
        (normalizedBase || "workspace").slice(0, maxBaseLength).replace(/-+$/g, "") ||
        "workspace";

    return `${safeBase}-${generateRandomCode(codeLength)}`;
};

const isValidEmail = (email = "") => {
    if (!email || email.includes("..")) return false;
    const [localPart] = email.split("@");
    if (!localPart || localPart.startsWith(".") || localPart.endsWith(".")) return false;
    return EMAIL_REGEX.test(email);
};

// Check whether the user is workspace owner or holds the admin role
const isWorkspaceAdmin = (workspace, userId) => {
    if ((workspace.owner?._id || workspace.owner)?.toString() === userId) return true;
    return workspace.members.some(
        (m) => (m.user?._id || m.user)?.toString() === userId && m.role === "admin"
    );
};

// Strip raw inviteToken from API responses and expose inviteLink only to admins
const formatWorkspaceForUser = (workspace, userId) => {
    const obj = workspace.toObject ? workspace.toObject() : { ...workspace };
    const isAdmin = isWorkspaceAdmin(workspace, userId);
    const inviteLink = isAdmin && obj.inviteToken ? buildInviteLink(obj.slug, obj.inviteToken) : "";

    delete obj.inviteToken;

    return {
        ...obj,
        currentUserRole: isAdmin ? "admin" : "member",
        ...(isAdmin ? { inviteLink } : {}),
    };
};

// Sequentially delete child documents so MongoDB transactions stay valid
const runCascadeDelete = async (workspaceObjectId, session = null) => {
    const filter = { workspaceId: workspaceObjectId };
    const opts = session ? { session } : {};

    const statusHistoryRes = await ListingStatusHistory.deleteMany(filter, opts);
    const jobsRes = await SubmissionJob.deleteMany(filter, opts);
    const reviewsRes = await SellerReview.deleteMany(filter, opts);
    const validationsRes = await ValidationResult.deleteMany(filter, opts);
    const listingsRes = await AmazonListing.deleteMany(filter, opts);
    const importLogsRes = await ImportLog.deleteMany(filter, opts);
    const productsRes = await Product.deleteMany(filter, opts);
    const storesRes = await Store.deleteMany(filter, opts);
    const amazonStoresRes = await AmazonStore.deleteMany(filter, opts);
    const cleaningAuditsRes = await DataCleaningAudit.deleteMany(filter, opts);
    const supportTicketsRes = await SupportTicket.deleteMany(
        { workspaceId: workspaceObjectId.toString() },
        opts
    );
    const workspaceRes = await Workspace.deleteOne({ _id: workspaceObjectId }, opts);

    if (!workspaceRes.deletedCount) {
        const err = new Error("Workspace not found.");
        err.statusCode = 404;
        throw err;
    }

    return {
        statusHistory: statusHistoryRes.deletedCount || 0,
        submissionJobs: jobsRes.deletedCount || 0,
        sellerReviews: reviewsRes.deletedCount || 0,
        validationResults: validationsRes.deletedCount || 0,
        amazonListings: listingsRes.deletedCount || 0,
        importLogs: importLogsRes.deletedCount || 0,
        products: productsRes.deletedCount || 0,
        stores: storesRes.deletedCount || 0,
        amazonStores: amazonStoresRes.deletedCount || 0,
        dataCleaningAudits: cleaningAuditsRes.deletedCount || 0,
        supportTickets: supportTicketsRes.deletedCount || 0,
    };
    };


// 1. GET ALL WORKSPACES FOR LOGGED-IN USER
export const getMyWorkspaces = asyncHandler(async (req, res) => {
    const userId = req.user._id.toString();

    const workspaces = await Workspace.find({
        $or: [{ owner: req.user._id }, { "members.user": req.user._id }],
    })
        .populate("owner", "fullName email")
        .populate("members.user", "fullName email")
        .sort({ createdAt: -1 });

    return res.status(200).json({
        workspaces: workspaces.map((ws) => formatWorkspaceForUser(ws, userId)),
    });
});

// 2. CREATE WORKSPACE (Slug is auto-generated securely on the backend)
export const createWorkspace = asyncHandler(async (req, res) => {
    const cleanName = String(req.body?.name || "")
        .replace(/\s+/g, " ")
        .trim();

    if (!cleanName) {
        return res.status(400).json({ error: "Workspace name is required." });
    }
    if (cleanName.length < 2 || cleanName.length > 60) {
        return res.status(400).json({
            error: "Workspace name must be between 2 and 60 characters.",
        });
    }

    let workspace = null;
    for (let attempt = 0; attempt < MAX_CREATE_RETRIES; attempt += 1) {
        // Widen suffix length after repeated collisions
        const codeLength = attempt < 3 ? 4 : 6;
        const slug = buildWorkspaceSlug(cleanName, codeLength);
        const inviteToken = crypto.randomBytes(16).toString("hex");

        try {
            workspace = await Workspace.create({
                name: cleanName,
                slug,
                owner: req.user._id,
                inviteToken,
                members: [{ user: req.user._id, role: "admin" }],
            });
            break;
        } catch (err) {
            const dupField = Object.keys(err?.keyPattern || {})[0];
            const isRetryableCollision =
                err?.code === 11000 &&
                (!dupField || dupField === "slug" || dupField === "inviteToken");

            if (isRetryableCollision && attempt < MAX_CREATE_RETRIES - 1) {
                continue;
            }
            throw err;
        }
    }

    if (!workspace) {
        return res.status(500).json({
            error: "Unable to create workspace right now. Please try again.",
        });
    }

    await workspace.populate([
        { path: "owner", select: "fullName email" },
        { path: "members.user", select: "fullName email" },
    ]);

    const formatted = formatWorkspaceForUser(workspace, req.user._id.toString());

    return res.status(201).json({
        message: "Workspace created successfully",
        workspace: formatted,
        inviteLink: formatted.inviteLink,
    });
});

// 3. INVITE MEMBER VIA EMAIL (Used from Settings -> Team)
export const inviteMemberByEmail = asyncHandler(async (req, res) => {
    const { workspaceId, email } = req.body || {};
    const cleanEmail = String(email || "").trim().toLowerCase();

    if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) {
        return res.status(400).json({ error: "A valid workspace ID is required." });
    }
    if (!isValidEmail(cleanEmail)) {
        return res.status(400).json({ error: "Please enter a valid email address." });
    }
    if (cleanEmail === req.user.email?.toLowerCase()) {
        return res.status(400).json({ error: "You are already a member of this workspace." });
    }

    const workspace = await Workspace.findById(workspaceId).populate(
        "members.user",
        "fullName email"
    );
    if (!workspace) {
        return res.status(404).json({ error: "Workspace not found." });
    }

    if (!isWorkspaceAdmin(workspace, req.user._id.toString())) {
        return res.status(403).json({ error: "Only admins can invite other members." });
    }

    const alreadyMember = workspace.members.some(
        (m) => m.user?.email?.toLowerCase() === cleanEmail
    );
    if (alreadyMember) {
        return res.status(409).json({ error: "This user is already a member of this workspace." });
    }

    const inviteLink = buildInviteLink(workspace.slug, workspace.inviteToken);
    const message =
        `${req.user.fullName} invited you to join the "${workspace.name}" workspace on AmazonMap AI.\n\n` +
        `Click the link below to join:\n${inviteLink}\n\n` +
        `Sign up or log in with this link to access the workspace.`;

    try {
        await sendEmail({
            email: cleanEmail,
            subject: `Join ${workspace.name} on AmazonMap AI`,
            message,
        });
        return res.status(200).json({ message: "Invitation email sent successfully." });
    } catch {
        return res.status(500).json({ error: "Email couldn't be sent. Please try again." });
    }
});

// 4. JOIN WORKSPACE (User clicks invite link)
export const joinWorkspace = asyncHandler(async (req, res) => {
    const cleanSlug = String(req.params?.slug || "").trim().toLowerCase();
    const cleanToken = String(req.query?.token || "").trim();
    const userId = req.user._id.toString();

    if (!cleanSlug || !cleanToken) {
        return res.status(400).json({ error: "Invalid invite link." });
    }

    const workspace = await Workspace.findOne({
        slug: cleanSlug,
        inviteToken: cleanToken,
    });
    if (!workspace) {
        return res.status(400).json({
            error: "Invalid invite link or workspace does not exist.",
        });
    }

    const isAlreadyMember =
        workspace.owner?.toString() === userId ||
        workspace.members.some((m) => m.user?.toString() === userId);

    if (isAlreadyMember) {
        return res.status(200).json({
            message: "You are already a member of this workspace.",
            workspace: formatWorkspaceForUser(workspace, userId),
        });
    }

    workspace.members.push({ user: req.user._id, role: "member" });
    await workspace.save();
    await workspace.populate([
        { path: "owner", select: "fullName email" },
        { path: "members.user", select: "fullName email" },
    ]);

    return res.status(200).json({
        message: "Successfully joined the workspace!",
        workspace: formatWorkspaceForUser(workspace, userId),
    });
});

// 5. DELETE WORKSPACE (Admin/Owner only — permanent cascade delete)
export const deleteWorkspace = asyncHandler(async (req, res) => {
    const workspaceId = String(req.params?.workspaceId || "").trim();
    const userId = req.user._id.toString();

    if (!workspaceId || !mongoose.Types.ObjectId.isValid(workspaceId)) {
        return res.status(400).json({ error: "A valid workspace ID is required." });
    }

    const workspace = await Workspace.findById(workspaceId).select("name owner members");
    if (!workspace) {
        return res.status(404).json({ error: "Workspace not found." });
    }

    if (!isWorkspaceAdmin(workspace, userId)) {
        return res.status(403).json({
            error: "Only workspace admins can delete this workspace.",
        });
    }

    let deletedCounts;
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            deletedCounts = await runCascadeDelete(workspace._id, session);
        });
    } catch (err) {
        if (err?.statusCode === 404) {
            return res.status(404).json({ error: err.message });
        }

        // Fall back safely on standalone local MongoDB instances without replica sets
        const isTxnUnsupported =
            err?.code === 20 ||
            /Transaction numbers are only allowed|does not support transactions/i.test(
                err?.message || ""
            );

        if (!isTxnUnsupported) {
            throw err;
        }

        try {
            deletedCounts = await runCascadeDelete(workspace._id);
        } catch (fallbackErr) {
            if (fallbackErr?.statusCode === 404) {
                return res.status(404).json({ error: fallbackErr.message });
            }
            throw fallbackErr;
        }
    } finally {
        await session.endSession();
    }

    return res.status(200).json({
        message: `"${workspace.name}" deleted successfully.`,
        deletedWorkspaceId: workspace._id.toString(),
        deletedCounts,
    });
});