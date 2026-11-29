import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { JwtService } from '@nestjs/jwt';
import { Model } from 'mongoose';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { User, UserDocument, UserRole } from '../users/schemas/user.schema';
import { Patient, PatientDocument } from '../patients/schemas/patient.schema';
import { Doctor, DoctorDocument } from '../doctors/schemas/doctor.schema';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { MailService } from '../mail/mail.service';

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Patient.name) private patients: Model<PatientDocument>,
    @InjectModel(Doctor.name) private doctors: Model<DoctorDocument>,
    private jwt: JwtService,
    private mail: MailService,
  ) {}
  private hashToken(token: string) { return createHash('sha256').update(token).digest('hex'); }
  private newToken() { return randomBytes(32).toString('hex'); }

  async register(dto: RegisterDto) {
    const email = dto.email.toLowerCase().trim();
    if (await this.users.exists({ email })) throw new ConflictException('An account with this email already exists');
    if (dto.role === UserRole.ADMIN) throw new BadRequestException('Admin accounts cannot be self-registered');
    const role = dto.role === UserRole.DOCTOR ? UserRole.DOCTOR : UserRole.PATIENT;
    const passwordHash = await bcrypt.hash(dto.password, 12);
    const token = this.newToken();
    const user = await this.users.create({ email, passwordHash, role, firstName: dto.firstName.trim(), lastName: dto.lastName.trim(), isEmailVerified: false, emailVerificationTokenHash: this.hashToken(token), emailVerificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) });
    const profile = { user: user._id, firstName: dto.firstName.trim(), lastName: dto.lastName.trim(), phone: dto.phone?.trim() };
    try {
      if (role === UserRole.DOCTOR) await this.doctors.create({ ...profile, qualification: dto.qualification, experienceYears: dto.experienceYears, bio: dto.bio, clinicAddress: dto.clinicAddress, published: true, active: true });
      else await this.patients.create({ ...profile, dateOfBirth: dto.dateOfBirth ? new Date(dto.dateOfBirth) : undefined, gender: dto.gender, address: dto.address });
    } catch (error) {
      await this.users.findByIdAndDelete(user._id);
      throw error;
    }
    // Keep the pending account if Brevo is temporarily unavailable; the user can request another link.
    await this.mail.sendVerificationEmail(email, `${dto.firstName} ${dto.lastName}`, token);
    return { message: 'Account created. Check your email for a verification link before logging in.', data: { email, verificationRequired: true } };
  }

  async verifyEmail(token: string) {
    if (!token) throw new BadRequestException('Verification token is required');
    const user = await this.users.findOne({ emailVerificationTokenHash: this.hashToken(token), emailVerificationExpiresAt: { $gt: new Date() } }).select('+emailVerificationTokenHash');
    if (!user) throw new BadRequestException('This verification link is invalid or has expired');
    user.isEmailVerified = true; user.emailVerificationTokenHash = undefined; user.emailVerificationExpiresAt = undefined; await user.save();
    return { message: 'Email verified successfully. You can now log in.' };
  }

  async resendVerification(emailInput: string) {
    const email = String(emailInput || '').toLowerCase().trim();
    const user = await this.users.findOne({ email });
    // Avoid exposing whether an account exists.
    if (!user || user.isEmailVerified) return { message: 'If the account requires verification, a new email has been sent.' };
    const token = this.newToken(); user.emailVerificationTokenHash = this.hashToken(token); user.emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); await user.save();
    await this.mail.sendVerificationEmail(email, `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'there', token);
    return { message: 'If the account requires verification, a new email has been sent.' };
  }

  async forgotPassword(emailInput: string) {
    const email = String(emailInput || '').toLowerCase().trim();
    const user = await this.users.findOne({ email });
    if (user) { const token = this.newToken(); user.passwordResetTokenHash = this.hashToken(token); user.passwordResetExpiresAt = new Date(Date.now() + 60 * 60 * 1000); await user.save(); await this.mail.sendPasswordResetEmail(email, `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'there', token); }
    return { message: 'If an account exists for this email, password reset instructions have been sent.' };
  }

  async resetPassword(token: string, password: string) {
    if (!token || !password || password.length < 8) throw new BadRequestException('A valid reset token and a password of at least 8 characters are required');
    const user = await this.users.findOne({ passwordResetTokenHash: this.hashToken(token), passwordResetExpiresAt: { $gt: new Date() } }).select('+passwordResetTokenHash');
    if (!user) throw new BadRequestException('This password reset link is invalid or has expired');
    user.passwordHash = await bcrypt.hash(password, 12); user.passwordResetTokenHash = undefined; user.passwordResetExpiresAt = undefined; await user.save();
    return { message: 'Password reset successfully. You can now log in.' };
  }

  async login(dto: LoginDto) {
    const user = await this.users.findOne({ email: dto.email.toLowerCase().trim() }).select('+passwordHash');
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) throw new UnauthorizedException('Invalid email or password');
    if (!user.isActive) throw new UnauthorizedException('Your account has been deactivated');
    if (user.isEmailVerified === false) throw new UnauthorizedException('Please verify your email address before logging in. You can request a new verification email.');
    // Accounts created before email verification was introduced remain usable. New registrations are explicitly marked false.
    if (user.isEmailVerified === undefined) { user.isEmailVerified = true; await user.save(); }
    user.lastLoginAt = new Date(); await user.save(); return this.issueToken(user);
  }
  private async issueToken(user: UserDocument) {
    const accessToken = await this.jwt.signAsync({ sub: user._id.toString(), email: user.email, role: user.role });
    return { message: 'Authentication successful', data: { accessToken, tokenType: 'Bearer', user: { id: user._id.toString(), email: user.email, role: user.role, firstName: user.firstName, lastName: user.lastName } } };
  }
}
