import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Availability, AvailabilityDocument } from './schemas/availability.schema';
import { Doctor, DoctorDocument } from '../doctors/schemas/doctor.schema';
import { DoctorService, DoctorServiceDocument } from '../doctor-services/schemas/doctor-service.schema';
import { BlockedDate, BlockedDateDocument } from '../blocked-dates/schemas/blocked-date.schema';
import { Appointment, AppointmentDocument } from '../appointments/schemas/appointment.schema';
@Injectable()
export class AvailabilityService {
  constructor(
    @InjectModel(Availability.name) private model: Model<AvailabilityDocument>,
    @InjectModel(Doctor.name) private doctors: Model<DoctorDocument>,
    @InjectModel(DoctorService.name) private services: Model<DoctorServiceDocument>,
    @InjectModel(BlockedDate.name) private blocked: Model<BlockedDateDocument>,
    @InjectModel(Appointment.name) private appointments: Model<AppointmentDocument>,
  ) {}
  list(doctorId: string) { if (!doctorId || !Types.ObjectId.isValid(doctorId)) return []; return this.model.find({ doctor: new Types.ObjectId(doctorId), active: true }).sort({ dayOfWeek: 1, startTime: 1 }); }
  async slots(doctorId: string, serviceId: string, dateInput: string) {
    if (!Types.ObjectId.isValid(doctorId) || !Types.ObjectId.isValid(serviceId) || !/^\d{4}-\d{2}-\d{2}$/.test(dateInput || '')) {
      throw new BadRequestException('Valid doctorId, serviceId and date (YYYY-MM-DD) are required');
    }
    const date = new Date(`${dateInput}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateInput) {
      throw new BadRequestException('Invalid appointment date');
    }
    const doctor = await this.doctors.findOne({ _id: doctorId, active: true, published: true });
    if (!doctor) throw new NotFoundException('Doctor not found');
    const service = await this.services.findOne({ _id: serviceId, doctor: doctor._id, active: true });
    if (!service) throw new NotFoundException('Doctor service not found');
    const dayStart = new Date(date); const dayEnd = new Date(date); dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);
    if (await this.blocked.exists({ doctor: doctor._id, active: true, date: { $gte: dayStart, $lt: dayEnd } })) return [];
    const day = date.getUTCDay();
    const hours = await this.model.find({ doctor: doctor._id, dayOfWeek: day, active: true }).sort({ startTime: 1 });
    const existing = await this.appointments.find({ doctor: doctor._id, status: { $in: ['PENDING', 'CONFIRMED'] }, startsAt: { $lt: dayEnd }, endsAt: { $gt: dayStart } }).select('startsAt endsAt');
    const result: { startsAt: string; endsAt: string; available: boolean }[] = [];
    const duration = Number(service.durationMinutes || 30);
    const now = Date.now();
    for (const hour of hours) {
      const [sh, sm] = hour.startTime.split(':').map(Number);
      const [eh, em] = hour.endTime.split(':').map(Number);
      let cursor = new Date(date); cursor.setUTCHours(sh, sm, 0, 0);
      const limit = new Date(date); limit.setUTCHours(eh, em, 0, 0);
      while (cursor.getTime() + duration * 60000 <= limit.getTime()) {
        const end = new Date(cursor.getTime() + duration * 60000);
        const available = cursor.getTime() > now && !existing.some(a => a.startsAt < end && a.endsAt > cursor);
        if (available) result.push({ startsAt: cursor.toISOString(), endsAt: end.toISOString(), available: true });
        cursor = new Date(cursor.getTime() + duration * 60000);
      }
    }
    return result;
  }

  async create(userId: string, body: any) { const day = Number(body.dayOfWeek); const startTime = String(body.startTime ?? ''); const endTime = String(body.endTime ?? ''); if (!Number.isInteger(day) || day < 0 || day > 6) throw new BadRequestException('dayOfWeek must be a number from 0 (Sunday) to 6 (Saturday)'); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)) throw new BadRequestException('Use 24-hour HH:mm times'); if (startTime >= endTime) throw new BadRequestException('End time must be later than start time'); const doctor = await this.doctors.findOne({ user: new Types.ObjectId(userId) }); if (!doctor) throw new NotFoundException('Doctor profile not found for the signed-in account'); return this.model.create({ dayOfWeek: day, startTime, endTime, doctor: doctor._id }); }
  async remove(userId: string, id: string) { const doctor = await this.doctors.findOne({ user: new Types.ObjectId(userId) }); if (!doctor) throw new NotFoundException('Doctor profile not found for the signed-in account'); if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Availability not found'); const item = await this.model.findOneAndUpdate({ _id: id, doctor: doctor._id, active: true }, { $set: { active: false } }, { new: true }); if (!item) throw new NotFoundException('Availability not found'); return item; }
}
