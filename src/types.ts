/** Status of a human/agent decision on an important email. */
export type ApprovalStatus = "pending" | "ignored" | "sent" | "regenerated";

/** @deprecated Use ApprovalStatus */
export type TelegramApprovalStatus = ApprovalStatus;

export type ProcessedMessageState =
  | "non_important"
  | "awaiting_approval"
  | "ignored"
  | "sent";

export type AiAnalysisResult = {
  important: boolean;
  summary: string;
  whyItMatters: string;
  suggestedReply: string;
};

export type EmailAddressHeader = {
  name?: string;
  email?: string;
  raw?: string;
};

export type GmailEmail = {
  messageId: string;
  threadId: string;
  from: EmailAddressHeader;
  subject: string;
  date?: string;
  messageIdHeader?: string; // RFC 5322 Message-ID
  references?: string;
  inReplyTo?: string;
  bodyText: string;
};

export type PendingApproval = {
  approvalId: string;
  messageId: string;
  threadId: string;
  status: ApprovalStatus;
  createdAt: string;
  updatedAt: string;

  // AI payload (kept for Regenerate/Show full email)
  from: string;
  subject: string;
  summary: string;
  whyItMatters: string;
  suggestedReply: string;
  fullEmailText: string;
};

