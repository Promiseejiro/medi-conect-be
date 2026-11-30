import { Body, Controller, Get, Post, Delete, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { AvailabilityService } from './availability.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { authenticatedUserId } from '../common/utils/auth-user';
@ApiTags('Availability') @Controller('availability')
export class AvailabilityController {
  constructor(private service: AvailabilityService) {}
  @Get('slots') slots(@Query('doctorId') doctorId: string, @Query('serviceId') serviceId: string, @Query('date') date: string) { return this.service.slots(doctorId, serviceId, date); }
  @Get() list(@Query('doctorId') id: string) { return this.service.list(id); }
  @Post() @ApiBearerAuth() @UseGuards(JwtAuthGuard, RolesGuard) @Roles('DOCTOR') create(@CurrentUser() user: any, @Body() body: any) { return this.service.create(authenticatedUserId(user), body); }
  @Delete(':id') @ApiBearerAuth() @UseGuards(JwtAuthGuard, RolesGuard) @Roles('DOCTOR') remove(@CurrentUser() user: any, @Param('id') id: string) { return this.service.remove(authenticatedUserId(user), id); }
}
