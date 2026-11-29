import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';

@Injectable()
export class GoogleMeetService {
  private readonly logger = new Logger(GoogleMeetService.name);
  constructor(private readonly config: ConfigService) {}

  async createMeeting(input: { title: string; description?: string; startsAt: Date; endsAt: Date; attendeeEmails?: string[] }) {
    const clientId = this.config.get<string>('GOOGLE_CLIENT_ID');
    const clientSecret = this.config.get<string>('GOOGLE_CLIENT_SECRET');
    const refreshToken = this.config.get<string>('GOOGLE_REFRESH_TOKEN');
    const calendarId = this.config.get<string>('GOOGLE_CALENDAR_ID', 'primary');
    if (!clientId || !clientSecret || !refreshToken) {
      throw new ServiceUnavailableException('Google Meet is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN.');
    }
    try {
      const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' }),
      });
      const tokenData: any = await tokenResponse.json();
      if (!tokenResponse.ok || !tokenData.access_token) throw new Error(tokenData.error_description || 'Google OAuth token refresh failed');

      const event = {
        summary: input.title,
        description: input.description || 'MediConnect online consultation',
        start: { dateTime: input.startsAt.toISOString() },
        end: { dateTime: input.endsAt.toISOString() },
        attendees: (input.attendeeEmails || []).filter(Boolean).map(email => ({ email })),
        conferenceData: { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } },
      };
      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?conferenceDataVersion=1&sendUpdates=all`;
      const response = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${tokenData.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(event) });
      const data: any = await response.json();
      if (!response.ok) throw new Error(data.error?.message || 'Google Calendar could not create the Meet event');
      const meetUrl = data.hangoutLink || data.conferenceData?.entryPoints?.find((x: any) => x.entryPointType === 'video')?.uri;
      if (!meetUrl) throw new Error('Google Calendar did not return a Google Meet link');
      return { meetingUrl: meetUrl as string, calendarEventId: data.id as string };
    } catch (error: any) {
      this.logger.error(`Google Meet creation failed: ${error?.message || error}`);
      throw new ServiceUnavailableException(error?.message || 'Unable to generate a Google Meet link');
    }
  }
}
