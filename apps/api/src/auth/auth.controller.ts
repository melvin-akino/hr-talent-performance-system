import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Req,
  BadRequestException,
} from '@nestjs/common';
import { z } from 'zod';
import { AuthService } from './auth.service';
import { AuthGuard, type AuthenticatedRequest } from './auth.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1, 'Password is required'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z
    .string()
    .min(12, 'New password must be at least 12 characters long')
    .max(256, 'New password is too long'),
});

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  @UseGuards(RateLimitGuard)
  @RateLimit({ keyPrefix: 'auth-login', windowMs: 15 * 60 * 1000, max: 20 })
  async login(@Body() body: unknown) {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }

    return this.authService.login(parsed.data.email, parsed.data.password);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  async me(@Req() req: AuthenticatedRequest) {
    return this.authService.getMe(req.auth.employeeId, req.auth.requestId);
  }

  @Post('change-password')
  @UseGuards(AuthGuard, RateLimitGuard)
  @RateLimit({ keyPrefix: 'auth-change-pw', windowMs: 15 * 60 * 1000, max: 10 })
  async changePassword(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const parsed = changePasswordSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    return this.authService.changePassword(
      req.auth.employeeId,
      parsed.data.currentPassword,
      parsed.data.newPassword,
      req.auth.requestId,
    );
  }
}
