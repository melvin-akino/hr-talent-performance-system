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

const forgotPasswordSchema = z.object({
  email: z.string().email('Valid email is required'),
});

const resetPasswordSchema = z.object({
  token: z.string().min(10, 'Reset token is required'),
  newPassword: z
    .string()
    .min(12, 'New password must be at least 12 characters long')
    .max(256, 'New password is too long'),
});

const provisionSchema = z.object({
  employeeId: z.string().uuid('Valid employeeId is required'),
  email: z.string().email().optional(),
  mode: z.enum(['invite_link', 'temp_password']).optional(),
  temporaryPassword: z.string().min(12).max(256).optional(),
});

const bulkProvisionSchema = z.object({
  employeeIds: z.array(z.string().uuid()).max(200).optional(),
  mode: z.enum(['invite_link', 'temp_password']).optional(),
});

const adminResetSchema = z.object({
  employeeId: z.string().uuid('Valid employeeId is required'),
  mode: z.enum(['reset_link', 'temp_password']).optional(),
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

  @Post('forgot-password')
  @UseGuards(RateLimitGuard)
  @RateLimit({ keyPrefix: 'auth-forgot-pw', windowMs: 15 * 60 * 1000, max: 5 })
  async forgotPassword(@Req() req: any, @Body() body: unknown) {
    const parsed = forgotPasswordSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    const origin = typeof req?.headers?.origin === 'string' ? req.headers.origin : undefined;
    return this.authService.requestPasswordReset(parsed.data.email, origin);
  }

  @Post('reset-password')
  @UseGuards(RateLimitGuard)
  @RateLimit({ keyPrefix: 'auth-reset-pw', windowMs: 15 * 60 * 1000, max: 10 })
  async resetPassword(@Body() body: unknown) {
    const parsed = resetPasswordSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    return this.authService.resetPasswordWithToken(parsed.data.token, parsed.data.newPassword);
  }

  @Get('credentials/status')
  @UseGuards(AuthGuard)
  async credentialStatuses(@Req() req: AuthenticatedRequest) {
    return this.authService.listCredentialStatuses(req.auth);
  }

  @Post('credentials/provision')
  @UseGuards(AuthGuard)
  async provisionCredential(@Req() req: AuthenticatedRequest & { headers?: any }, @Body() body: unknown) {
    const parsed = provisionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    const origin = typeof req?.headers?.origin === 'string' ? req.headers.origin : undefined;
    return this.authService.provisionEmployeeCredential(req.auth, parsed.data, origin);
  }

  @Post('credentials/bulk-provision')
  @UseGuards(AuthGuard)
  async bulkProvisionCredentials(@Req() req: AuthenticatedRequest & { headers?: any }, @Body() body: unknown) {
    const parsed = bulkProvisionSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    const origin = typeof req?.headers?.origin === 'string' ? req.headers.origin : undefined;
    return this.authService.bulkProvisionCredentials(req.auth, parsed.data, origin);
  }

  @Post('credentials/reset')
  @UseGuards(AuthGuard)
  async resetCredential(@Req() req: AuthenticatedRequest & { headers?: any }, @Body() body: unknown) {
    const parsed = adminResetSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    const origin = typeof req?.headers?.origin === 'string' ? req.headers.origin : undefined;
    return this.authService.adminResetEmployeePassword(req.auth, parsed.data, origin);
  }
}
