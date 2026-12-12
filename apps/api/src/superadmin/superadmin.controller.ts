import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Body,
  UseGuards,
  Req,
  BadRequestException,
} from '@nestjs/common';
import { z } from 'zod';
import { SuperadminService, type CreateTenantDto } from './superadmin.service';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard';
import { SuperadminGuard } from './superadmin.guard';
import { RateLimit, RateLimitGuard } from '../common/rate-limit.guard';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1, 'Password is required'),
});

const createTenantSchema = z
  .object({
    name: z.string().min(2).optional(),
    companyName: z.string().min(2).optional(),
    code: z.string().min(2).max(10),
    slug: z.string().min(2).max(63).optional(),
    adminEmail: z.string().email(),
    adminPassword: z.string().min(12, 'Password must be at least 12 characters'),
    adminFirstName: z.string().min(1),
    adminLastName: z.string().min(1),
    planTier: z.enum(['starter', 'professional', 'enterprise']).optional(),
    maxEmployees: z.number().int().positive().max(100_000).optional(),
    features: z.record(z.boolean()).optional(),
  })
  .refine((d) => Boolean(d.name || d.companyName), {
    message: 'Company name is required',
    path: ['companyName'],
  });

const updateStatusSchema = z.object({
  status: z.enum(['active', 'trial', 'suspended', 'cancelled']),
});

const updateLimitsSchema = z.object({
  maxEmployees: z.coerce.number().int().positive().max(100_000).optional(),
  planTier: z.enum(['starter', 'professional', 'enterprise']).optional(),
});

@Controller('superadmin')
export class SuperadminController {
  constructor(private readonly superadminService: SuperadminService) {}

  @Post('auth/login')
  @UseGuards(RateLimitGuard)
  @RateLimit({ keyPrefix: 'superadmin-login', windowMs: 15 * 60 * 1000, max: 10 })
  async login(@Body() body: unknown) {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    return this.superadminService.login(parsed.data.email, parsed.data.password);
  }

  @Get('auth/me')
  @UseGuards(AuthGuard, SuperadminGuard)
  async me(@Req() req: AuthenticatedRequest) {
    return {
      id: req.auth.employeeId,
      isSuperAdmin: true,
    };
  }

  @Get('tenants')
  @UseGuards(AuthGuard, SuperadminGuard)
  async listTenants() {
    return this.superadminService.listTenants();
  }

  @Get('tenants/:id')
  @UseGuards(AuthGuard, SuperadminGuard)
  async getTenant(@Param('id') id: string) {
    return this.superadminService.getTenant(id);
  }

  @Post('tenants')
  @UseGuards(AuthGuard, SuperadminGuard)
  async createTenant(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const parsed = createTenantSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    const companyName = parsed.data.name || parsed.data.companyName || 'Company';
    const actor = req.auth.email ?? req.auth.subject;
    return this.superadminService.createTenant(
      { ...parsed.data, companyName } as CreateTenantDto,
      actor,
    );
  }

  @Patch('tenants/:id/features')
  @UseGuards(AuthGuard, SuperadminGuard)
  async updateFeatures(
    @Param('id') id: string,
    @Body() body: any,
    @Req() req: AuthenticatedRequest,
  ) {
    const features = body?.features && typeof body.features === 'object' ? body.features : body;
    return this.superadminService.updateFeatures(id, features, req.auth.email ?? req.auth.subject);
  }

  @Patch('tenants/:id/status')
  @UseGuards(AuthGuard, SuperadminGuard)
  async updateStatus(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = updateStatusSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    return this.superadminService.updateStatus(id, parsed.data.status, req.auth.email ?? req.auth.subject);
  }

  @Patch('tenants/:id/limits')
  @UseGuards(AuthGuard, SuperadminGuard)
  async updateLimits(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = updateLimitsSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => i.message).join(', '));
    }
    return this.superadminService.updateLimits(id, parsed.data, req.auth.email ?? req.auth.subject);
  }

  @Post('tenants/:id/impersonate')
  @UseGuards(AuthGuard, SuperadminGuard)
  async impersonate(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.superadminService.impersonateTenant(id, req.auth.email ?? req.auth.subject);
  }
}
