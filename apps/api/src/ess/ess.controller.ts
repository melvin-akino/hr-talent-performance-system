import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard';
import { EssService } from './ess.service';
import { sanitizeFilename } from '../common/roles';

@Controller('ess')
@UseGuards(AuthGuard)
export class EssController {
  constructor(private readonly ess: EssService) {}

  @Get('announcements')
  listAnnouncements(@Req() req: AuthenticatedRequest) {
    return this.ess.listAnnouncements(req.auth);
  }

  @Post('announcements')
  createAnnouncement(
    @Req() req: AuthenticatedRequest,
    @Body()
    body: {
      title: string;
      category?: string;
      body: string;
      isPinned?: boolean;
      expiresAt?: string;
    },
  ) {
    return this.ess.createAnnouncement(req.auth, body);
  }

  @Delete('announcements/:id')
  deleteAnnouncement(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ess.deleteAnnouncement(req.auth, id);
  }

  @Get('profile')
  getMyProfile(@Req() req: AuthenticatedRequest) {
    return this.ess.getMyProfile(req.auth);
  }

  @Get('coe')
  generateCoe(
    @Req() req: AuthenticatedRequest,
    @Query('includeCompensation') includeCompensation?: string,
  ) {
    return this.ess.generateCoe(req.auth, includeCompensation === 'true');
  }

  @Get('profile-requests')
  listProfileRequests(@Req() req: AuthenticatedRequest) {
    return this.ess.listProfileRequests(req.auth);
  }

  @Post('profile-requests')
  submitProfileRequest(
    @Req() req: AuthenticatedRequest,
    @Body()
    body: {
      requestType: string;
      requestedChanges: Record<string, string>;
      reason: string;
    },
  ) {
    return this.ess.submitProfileRequest(req.auth, body);
  }

  @Post('profile-requests/:id/approve')
  approveProfileRequest(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note?: string },
  ) {
    return this.ess.reviewProfileRequest(req.auth, id, 'approved', body?.note);
  }

  @Post('profile-requests/:id/reject')
  rejectProfileRequest(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { note?: string },
  ) {
    return this.ess.reviewProfileRequest(req.auth, id, 'rejected', body?.note);
  }

  @Get('documents')
  listDocuments(@Req() req: AuthenticatedRequest, @Query('employeeId') employeeId?: string) {
    return this.ess.listDocuments(req.auth, employeeId);
  }

  @Post('documents')
  uploadDocument(
    @Req() req: AuthenticatedRequest,
    @Body()
    body: {
      employeeId?: string | null;
      docType: string;
      title: string;
      fileName: string;
      mimeType?: string;
      fileDataBase64: string;
      requiresAck?: boolean;
    },
  ) {
    return this.ess.uploadDocument(req.auth, body);
  }

  @Get('documents/:id/download')
  async downloadDocument(
    @Req() req: AuthenticatedRequest,
    @Res() res: Response,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const doc = await this.ess.getDocumentContent(req.auth, id);
    const buf = Buffer.from(doc.file_data_base64 || '', 'base64');
    const safeName = sanitizeFilename(doc.file_name, 'document');
    const allowedDownloadMimes = new Set([
      'application/pdf',
      'image/png',
      'image/jpeg',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'text/plain',
    ]);
    const contentType = allowedDownloadMimes.has(doc.mime_type)
      ? doc.mime_type
      : 'application/octet-stream';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    return res.send(buf);
  }

  @Post('documents/:id/acknowledge')
  acknowledgeDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ess.acknowledgeDocument(req.auth, id);
  }

  @Delete('documents/:id')
  deleteDocument(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ess.deleteDocument(req.auth, id);
  }
}

@Controller('offboarding')
@UseGuards(AuthGuard)
export class OffboardingController {
  constructor(private readonly ess: EssService) {}

  @Get()
  listCases(@Req() req: AuthenticatedRequest) {
    return this.ess.listOffboardingCases(req.auth);
  }

  @Post()
  createCase(
    @Req() req: AuthenticatedRequest,
    @Body()
    body: {
      employeeId: string;
      separationDate: string;
      separationReason?: string;
      remarks?: string;
    },
  ) {
    return this.ess.createOffboardingCase(req.auth, body);
  }

  @Patch('clearance/:itemId')
  updateClearanceItem(
    @Req() req: AuthenticatedRequest,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body() body: { status: 'pending' | 'cleared' | 'waived'; notes?: string },
  ) {
    return this.ess.updateClearanceItem(req.auth, itemId, body);
  }

  @Post(':id/compute-final-pay')
  computeFinalPay(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    body: {
      unpaidBasicPay?: number;
      separationPay?: number;
      otherAdditions?: number;
      otherDeductions?: number;
    },
  ) {
    return this.ess.computeFinalPay(req.auth, id, body);
  }

  @Post(':id/release')
  releaseFinalPay(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ess.releaseFinalPay(req.auth, id);
  }
}
