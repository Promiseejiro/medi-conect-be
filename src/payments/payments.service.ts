import { Injectable, NotFoundException, BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import { Payment, PaymentDocument } from './schemas/payment.schema';
import { Appointment, AppointmentDocument } from '../appointments/schemas/appointment.schema';
import { DoctorService, DoctorServiceDocument } from '../doctor-services/schemas/doctor-service.schema';
import { Notification, NotificationDocument } from '../notifications/schemas/notification.schema';

@Injectable()
export class PaymentsService {
  private stripe?: Stripe;
  private frontendUrl: string;
  constructor(
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(Appointment.name) private appointments: Model<AppointmentDocument>,
    @InjectModel(DoctorService.name) private services: Model<DoctorServiceDocument>,
    @InjectModel(Notification.name) private notifications: Model<NotificationDocument>,
    config: ConfigService,
  ) {
    const key = config.get<string>('STRIPE_SECRET_KEY');
    if (key) this.stripe = new Stripe(key);
    this.frontendUrl = (config.get<string>('FRONTEND_URL') || config.get<string>('APP_BASE_URL') || 'http://localhost:3001').replace(/\/$/, '');
  }

  private async notifyPayment(appointmentId: any, type: string, title: string, message: string) {
    try {
      const appointment = await this.appointments.findById(appointmentId)
        .populate({ path: 'patient', select: 'user' })
        .populate({ path: 'doctor', select: 'user' });
      if (!appointment) return;
      const patient = appointment.patient as any;
      const doctor = appointment.doctor as any;
      const recipients = [patient?.user, doctor?.user].filter(Boolean);
      if (recipients.length) await this.notifications.insertMany(recipients.map(user => ({ user, type, title, message, read: false })));
    } catch {
      // Payment status must remain authoritative even if notification delivery fails.
    }
  }

  async checkout(userId: string, appointmentId: string) {
    if (!this.stripe) throw new ServiceUnavailableException('Stripe is not configured');
    const appointment = await this.appointments.findById(appointmentId).populate('service').populate({ path: 'patient', select: 'user' });
    if (!appointment) throw new NotFoundException('Appointment not found');
    const patient = appointment.patient as any;
    if (!patient || patient.user.toString() !== userId) throw new NotFoundException('Appointment not found');
    if (appointment.status === 'CANCELLED' || appointment.status === 'COMPLETED') throw new BadRequestException('This appointment cannot be paid for');
    if (appointment.paymentStatus === 'PAID') throw new BadRequestException('This appointment has already been paid');
    const service = appointment.service as any;
    if (!service?.paymentRequired) throw new BadRequestException('Payment is not required for this appointment');
    if (!(Number(service.price) > 0)) throw new BadRequestException('The appointment service has an invalid payment amount');

    const payment = await this.payments.create({ appointment: appointment._id, amount: Number(service.price), currency: service.currency || 'USD', status: 'PENDING' });
    try {
      const currency = String(service.currency || 'USD').toLowerCase();
      const session = await this.stripe.checkout.sessions.create({
        mode: 'payment',
        payment_method_types: ['card'],
        line_items: [{ price_data: { currency, unit_amount: Math.round(Number(service.price) * 100), product_data: { name: service.name || 'MediConnect appointment' } }, quantity: 1 }],
        metadata: { paymentId: payment._id.toString(), appointmentId: appointment._id.toString(), userId },
        success_url: `${this.frontendUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${this.frontendUrl}/payment/cancel?appointment_id=${appointment._id}`,
      });
      if (!session.url) throw new Error('Stripe did not return a checkout URL');
      payment.stripeSessionId = session.id;
      await payment.save();
      appointment.paymentStatus = 'PENDING';
      await appointment.save();
      return { checkoutUrl: session.url, sessionId: session.id, paymentId: payment._id.toString() };
    } catch (error: any) {
      payment.status = 'FAILED'; await payment.save();
      throw new BadRequestException(error?.message || 'Unable to create Stripe checkout session');
    }
  }

  async webhook(signature: string, rawBody: Buffer, secret: string) {
    if (!this.stripe) throw new ServiceUnavailableException('Stripe is not configured');
    if (!secret) throw new ServiceUnavailableException('STRIPE_WEBHOOK_SECRET is not configured');
    if (!signature || !rawBody) throw new BadRequestException('Stripe webhook signature or raw body is missing');
    let event: Stripe.Event;
    try { event = this.stripe.webhooks.constructEvent(rawBody, signature, secret); }
    catch { throw new BadRequestException('Invalid Stripe webhook signature'); }

    if (event.type.startsWith('checkout.session.')) {
      const session = event.data.object as Stripe.Checkout.Session;
      const paymentId = session.metadata?.paymentId;
      if (!paymentId) return { received: true };
      const payment = await this.payments.findById(paymentId);
      if (!payment) return { received: true };

      if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
        if (session.payment_status === 'paid' && payment.status !== 'SUCCEEDED') {
          payment.status = 'SUCCEEDED';
          payment.stripePaymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : undefined;
          await payment.save();
          await this.appointments.findByIdAndUpdate(payment.appointment, { paymentStatus: 'PAID', status: 'CONFIRMED' });
          await this.notifyPayment(payment.appointment, 'PAYMENT_SUCCEEDED', 'Payment successful', 'Payment for an appointment was successful and the appointment is confirmed.');
        }
      } else if (['checkout.session.async_payment_failed', 'checkout.session.expired'].includes(event.type) && payment.status === 'PENDING') {
        payment.status = 'FAILED'; await payment.save();
        await this.appointments.findByIdAndUpdate(payment.appointment, { paymentStatus: 'FAILED' });
        await this.notifyPayment(payment.appointment, 'PAYMENT_FAILED', 'Payment unsuccessful', 'Payment for an appointment did not complete. Please review your appointment and try again if needed.');
      }
    }
    return { received: true };
  }
}
