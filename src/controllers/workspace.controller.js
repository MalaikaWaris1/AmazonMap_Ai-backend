import { Workspace } from "../models/Workspace.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import crypto from "crypto";
import { sendEmail } from "../utils/sendEmail.js";

// 1. CREATE WORKSPACE (Updated with Invite Token)
export const createWorkspace = asyncHandler(async (req, res) => {
    const { name, slug } = req.body;

    if (!name || !slug) {
        return res.status(400).json({ error: "Name and slug are required" });
    }

    const existingWorkspace = await Workspace.findOne({ slug });
    if (existingWorkspace) {
        return res.status(409).json({ error: "This Workspace URL is already taken." });
    }

    // Ek unique invitation token auto-generate karein (e.g. invite-123xyz)
    const inviteToken = crypto.randomBytes(16).toString("hex");

    const workspace = await Workspace.create({
        name,
        slug,
        owner: req.user._id,
        inviteToken,
        members: [{ user: req.user._id, role: "admin" }],
    });

    res.status(201).json({ 
        message: "Workspace created successfully", 
        workspace,
        inviteLink: `${process.env.CORS_ORIGIN}/join/${workspace.slug}?token=${inviteToken}` // Front-end join url
    });
});

// 2. INVITE MEMBER VIA EMAIL
export const inviteMemberByEmail = asyncHandler(async (req, res) => {
    const { workspaceId, email } = req.body;

    if (!email) {
        return res.status(400).json({ error: "Email is required to invite" });
    }

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
        return res.status(404).json({ error: "Workspace not found" });
    }

    // Check ke invite send karne wala is workspace ka owner ya admin hai
    const isAdmin = workspace.members.some(
        m => m.user.toString() === req.user._id.toString() && m.role === "admin"
    );
    if (!isAdmin) {
        return res.status(403).json({ error: "Only admins can invite other members" });
    }

    // Invitation link generate karna
    const inviteLink = `${process.env.CORS_ORIGIN}/join/${workspace.slug}?token=${workspace.inviteToken}`;
    const message = `Aapko ${req.user.fullName} ne "AmazonMap AI" workspace "${workspace.name}" mein join karne ki dawat di hai.\n\nWorkspace join karne ke liye is link par click karein:\n${inviteLink}\n\nYeh link click kar ke signup/login karein to aap space ka access pa sakein ge.`;

    try {
        await sendEmail({
            email,
            subject: `Join ${workspace.name} on AmazonMap AI`,
            message,
        });
        res.status(200).json({ message: "Invitation email sent successfully" });
    } catch (error) {
        return res.status(500).json({ error: "Email couldn't be sent. Please try again." });
    }
});

// 3. JOIN WORKSPACE (User Click On Invite Link)
export const joinWorkspace = asyncHandler(async (req, res) => {
    const { slug } = req.params;
    const { token } = req.query; // Link se token nikalna 

    const workspace = await Workspace.findOne({ slug, inviteToken: token });
    if (!workspace) {
        return res.status(400).json({ error: "Invalid invite link or workspace does not exist" });
    }

    // Check check ke user pehle se member to nahi hai
    const isAlreadyMember = workspace.members.some(
        m => m.user.toString() === req.user._id.toString()
    );

    if (isAlreadyMember) {
        return res.status(200).json({ message: "You are already a member of this workspace", workspace });
    }

    // Doosre member ko is list mein include kar dein
    workspace.members.push({ user: req.user._id, role: "member" });
    await workspace.save();

    res.status(200).json({ message: "Successfully joined the workspace!", workspace });
});