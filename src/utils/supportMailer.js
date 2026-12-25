import { sendEmail } from "./sendEmail.js"; // apni existing file ka sahi path lagao

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export const sendSupportEmails = async (ticket) => {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return {
      adminNotified: false,
      userConfirmed: false,
      error: "SMTP env variables missing",
      lastAttemptAt: new Date(),
    };
  }

  const supportInbox = process.env.SUPPORT_EMAIL || process.env.SMTP_USER;
  const safeTicketId = escapeHtml(ticket.ticketId);
  const safeName = escapeHtml(ticket.userName || "there");
  const safeSubject = escapeHtml(ticket.subject);
  const safeCategory = escapeHtml(ticket.category);
  const safeMessage = escapeHtml(ticket.message).replace(/\n/g, "<br/>");
  const safeSku = escapeHtml(ticket.sku || "N/A");
  const safeWorkspace = escapeHtml(ticket.workspaceId || "N/A");

  // Step 3: Merchant ko confirmation email
  const userMail = sendEmail({
    email: ticket.userEmail,
    replyTo: supportInbox,
    subject: `[${ticket.ticketId}] We received your request`,
    message:
      `Hi ${ticket.userName || "there"},\n\n` +
      `We received your support request (${ticket.ticketId}). Our team usually replies within 24 hours (Mon-Fri).\n\n` +
      `Subject: ${ticket.subject}\n` +
      `Category: ${ticket.category}\n\n` +
      `${ticket.message}\n\n` +
      `Reply to this email anytime to add more details.`,
    html: `
      <div style="font-family: Arial, sans-serif; color: #111827; line-height: 1.5;">
        <p>Hi ${safeName},</p>
        <p>We received your support request (<strong>${safeTicketId}</strong>). Our team usually replies within <strong>24 hours (Mon–Fri)</strong>.</p>
        <div style="background: #f4f7f5; border: 1px solid #e1eae4; border-radius: 8px; padding: 12px 14px; margin: 14px 0;">
          <p style="margin: 0 0 6px;"><strong>Subject:</strong> ${safeSubject}</p>
          <p style="margin: 0 0 6px;"><strong>Category:</strong> ${safeCategory}</p>
          <p style="margin: 0;"><strong>Your message:</strong><br/>${safeMessage}</p>
        </div>
        <p style="color: #4b5563; font-size: 13px;">Reply to this email anytime to add more details.</p>
      </div>
    `,
  });

  // Admin alert email (seedha Reply press karo -> jawab merchant ko jayega)
  const adminMail = sendEmail({
    email: supportInbox,
    fromName: "AmazonMap_AI Support",
    replyTo: ticket.userEmail,
    subject: `[${ticket.ticketId}] ${String(ticket.category || "other").toUpperCase()} — ${ticket.subject}`,
    message:
      `Ticket: ${ticket.ticketId}\n` +
      `From: ${ticket.userName || "Merchant"} (${ticket.userEmail})\n` +
      `Workspace: ${ticket.workspaceId || "N/A"}\n` +
      `SKU: ${ticket.sku || "N/A"}\n\n` +
      `${ticket.message}`,
    html: `
      <div style="font-family: Arial, sans-serif; color: #111827; line-height: 1.5;">
        <h3 style="margin: 0 0 10px;">New Support Request (${safeTicketId})</h3>
        <p style="margin: 0 0 4px;"><strong>From:</strong> ${safeName} (${escapeHtml(ticket.userEmail)})</p>
        <p style="margin: 0 0 4px;"><strong>Category:</strong> ${safeCategory}</p>
        <p style="margin: 0 0 4px;"><strong>Workspace:</strong> ${safeWorkspace}</p>
        <p style="margin: 0 0 12px;"><strong>SKU:</strong> ${safeSku}</p>
        <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 12px;">
          ${safeMessage}
        </div>
        <p style="color: #4b5563; font-size: 12px; margin-top: 12px;">Seedha Reply press karo — jawab merchant ko chala jayega.</p>
      </div>
    `,
  });

  const [adminRes, userRes] = await Promise.allSettled([adminMail, userMail]);

  const errors = [];
  if (adminRes.status === "rejected") {
    errors.push(`admin: ${adminRes.reason?.message || "failed"}`);
  }
  if (userRes.status === "rejected") {
    errors.push(`user: ${userRes.reason?.message || "failed"}`);
  }

  return {
    adminNotified: adminRes.status === "fulfilled",
    userConfirmed: userRes.status === "fulfilled",
    error: errors.join(" | "),
    lastAttemptAt: new Date(),
  };
};