import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BrevoClient } from '@getbrevo/brevo';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly brevo?: BrevoClient;
  private readonly senderEmail: string;
  private readonly senderName: string;
  private readonly frontendUrl: string;
  constructor(private readonly config: ConfigService) {
    const key = this.config.get<string>('BREVO_API_KEY');
    this.senderEmail = this.config.get<string>('BREVO_SENDER_EMAIL', '');
    this.senderName = this.config.get<string>('BREVO_SENDER_NAME', 'MediConnect');
    this.frontendUrl = this.config.get<string>('FRONTEND_URL', 'http://localhost:3001').replace(/\/$/, '');
    if (key) this.brevo = new BrevoClient({ apiKey: key });
  }
  private escape(value: string) { return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
  async sendVerificationEmail(email: string, name: string, token: string) {
    const url = `${this.frontendUrl}/verify-email?token=${encodeURIComponent(token)}`;
    await this.send(email, 'Verify your MediConnect email address', `<p>Hello ${this.escape(name)},</p><p>Thanks for creating a MediConnect account. Please verify your email address to activate your account.</p><p><a href="${url}" style="display:inline-block;padding:12px 20px;background:#123f32;color:#fff;text-decoration:none;border-radius:8px">Verify email address</a></p><p>This link expires in 24 hours. If you did not create this account, ignore this email.</p>`);
  }

  async sendAppointmentCreated(input: { email: string; patientName: string; doctorName: string; serviceName: string; startsAt: Date; meetingUrl?: string }) {
    const date = input.startsAt.toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' });
    const meeting = input.meetingUrl ? `<p>Your online consultation link: <a href="${input.meetingUrl}">Join Google Meet</a></p>` : '';
    const html = `<p>Hello ${this.escape(input.patientName)},</p><p>Your MediConnect appointment request has been created.</p><ul><li>Doctor: ${this.escape(input.doctorName)}</li><li>Service: ${this.escape(input.serviceName)}</li><li>Date and time: ${this.escape(date)}</li></ul>${meeting}<p>You can review your appointment in your MediConnect account.</p>`;
    await this.send(input.email, 'Your MediConnect appointment details', html);
  }

  async sendPasswordResetEmail(email: string, name: string, token: string) {
    const url = `${this.frontendUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await this.send(email, 'Reset your MediConnect password', `<p>Hello ${this.escape(name)},</p><p>Use the link below to reset your password. It expires in 1 hour.</p><p><a href="${url}">Reset password</a></p><p>If you did not request this, ignore this email.</p>`);
  }
  private async send(email: string, subject: string, htmlContent: string) {
    if (!this.brevo || !this.senderEmail) { this.logger.error('Brevo is not configured. Set BREVO_API_KEY and BREVO_SENDER_EMAIL.'); throw new ServiceUnavailableException('Email delivery is temporarily unavailable'); }
    try { await this.brevo.transactionalEmails.sendTransacEmail({ subject, htmlContent, sender: { name: this.senderName, email: this.senderEmail }, to: [{ email: email.trim().toLowerCase() }] }); }
    catch (error: any) { this.logger.error(`Brevo email failed: ${error?.message || error}`); throw new ServiceUnavailableException('Unable to send email right now'); }
  }
}
