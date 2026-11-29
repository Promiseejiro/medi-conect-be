import { Body, Controller, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private service: AuthService) {}
  @Post('register') register(@Body() dto: RegisterDto) { return this.service.register(dto); }
  @Post('login') login(@Body() dto: LoginDto) { return this.service.login(dto); }
  @Post('verify-email') verifyEmail(@Body('token') token: string) { return this.service.verifyEmail(token); }
  @Post('resend-verification') resendVerification(@Body('email') email: string) { return this.service.resendVerification(email); }
  @Post('forgot-password') forgotPassword(@Body('email') email: string) { return this.service.forgotPassword(email); }
  @Post('reset-password') resetPassword(@Body() body: { token: string; password: string }) { return this.service.resetPassword(body.token, body.password); }
}
