import { google } from "googleapis";
import { base64UrlEncode } from "../../utils/base64url";
import { parseGmailFullMessage } from "../../utils/gmailPayload";
import type { AppConfig } from "../../config";
import { createOAuthClient, GMAIL_SCOPES } from "./gmailOAuth";
import type { GmailEmail } from "../../types";

export class GmailService {
  private gmail: any;
  private userEmail: string | null = null;

  constructor(private config: AppConfig) {
    const oauth2Client = createOAuthClient({
      clientId: config.GMAIL_OAUTH_CLIENT_ID,
      clientSecret: config.GMAIL_OAUTH_CLIENT_SECRET,
      redirectUri: config.GMAIL_OAUTH_REDIRECT_URI,
      refreshToken: config.GMAIL_REFRESH_TOKEN,
    });
    this.gmail = google.gmail({ version: "v1", auth: oauth2Client });
  }

  async init(): Promise<void> {
    const profile = await this.gmail.users.getProfile({ userId: "me" });
    this.userEmail = profile?.data?.emailAddress ?? null;
  }

  async getUserEmail(): Promise<string> {
    if (!this.userEmail) await this.init();
    if (!this.userEmail) throw new Error("Failed to resolve Gmail user email.");
    return this.userEmail;
  }

  async listCandidateMessageIds(opts: {
    maxResults: number;
  }): Promise<string[]> {
    const q = this.config.GMAIL_SEARCH_QUERY;
    const resp = await this.gmail.users.messages.list({
      userId: "me",
      q,
      maxResults: opts.maxResults,
    });
    const msgs = resp.data.messages ?? [];
    return msgs.map((m: any) => m.id).filter(Boolean);
  }

  async getMessage(messageId: string): Promise<GmailEmail> {
    const resp = await this.gmail.users.messages.get({
      userId: "me",
      id: messageId,
      format: "full",
    });
    return parseGmailFullMessage(resp.data);
  }

  private buildReplyRfc822(opts: {
    fromEmail: string;
    toEmail: string;
    subject: string;
    bodyText: string;
    inReplyTo?: string;
    references?: string;
  }): string {
    const lines: string[] = [];
    lines.push(`From: ${opts.fromEmail}`);
    lines.push(`To: ${opts.toEmail}`);
    lines.push(`Subject: ${opts.subject}`);
    lines.push(`MIME-Version: 1.0`);
    lines.push(`Content-Type: text/plain; charset="UTF-8"`);

    if (opts.inReplyTo) lines.push(`In-Reply-To: ${opts.inReplyTo}`);
    if (opts.references) lines.push(`References: ${opts.references}`);

    lines.push(""); // header/body separator
    // Use CRLF for RFC822 compliance
    return lines.join("\r\n") + "\r\n" + opts.bodyText + "\r\n";
  }

  private ensureRePrefix(subject: string): string {
    if (/^re:/i.test(subject.trim())) return subject.trim();
    return `Re: ${subject.trim()}`;
  }

  async createReplyDraft(opts: {
    original: GmailEmail;
    replyBodyText: string;
    // Provide threadId from original for correct conversation threading.
    threadId: string;
  }): Promise<{ draftId: string }> {
    const fromEmail = await this.getUserEmail();
    const toEmail = opts.original.from.email ?? "";
    if (!toEmail) {
      throw new Error(
        `Cannot reply: original sender email missing (messageId=${opts.original.messageId}).`
      );
    }

    const subject = this.ensureRePrefix(opts.original.subject);

    const inReplyTo =
      opts.original.messageIdHeader ??
      opts.original.inReplyTo ??
      undefined;

    // references: keep existing references, then add the original Message-ID
    let references: string | undefined = undefined;
    if (opts.original.references && opts.original.messageIdHeader) {
      references = `${opts.original.references} ${opts.original.messageIdHeader}`.trim();
    } else if (opts.original.references) {
      references = opts.original.references.trim();
    } else if (opts.original.messageIdHeader) {
      references = opts.original.messageIdHeader.trim();
    }

    const rfc822 = this.buildReplyRfc822({
      fromEmail,
      toEmail,
      subject,
      bodyText: opts.replyBodyText,
      inReplyTo,
      references,
    });

    const raw = base64UrlEncode(rfc822);

    const resp = await this.gmail.users.drafts.create({
      userId: "me",
      requestBody: {
        message: {
          raw,
          threadId: opts.threadId,
        },
      },
    });

    if (!resp.data.id) {
      throw new Error("Failed to create Gmail draft.");
    }
    return { draftId: resp.data.id };
  }

  async sendDraft(draftId: string): Promise<void> {
    await this.gmail.users.drafts.send({
      userId: "me",
      requestBody: { id: draftId },
    });
  }

  async getScopesDebug(): Promise<string> {
    return GMAIL_SCOPES.join(", ");
  }
}

