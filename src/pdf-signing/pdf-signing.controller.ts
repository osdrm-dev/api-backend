import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { PdfSigningService } from './pdf-signing.service';

@ApiTags('PDF signing')
@ApiBearerAuth()
@Controller('purchases/:purchaseId/attachments/:attachmentId/sign')
@UseGuards(JwtAuthGuard)
export class PdfSigningController {
  constructor(private readonly signing: PdfSigningService) {}

  @Get('status')
  @ApiOperation({ summary: 'Signing status of an attachment' })
  status(@Param('attachmentId') attachmentId: string) {
    return this.signing.getStatus(attachmentId);
  }

  @Post('retry')
  @Roles('ADMIN')
  @UseGuards(RolesGuard)
  @ApiOperation({ summary: 'Retry failed signing jobs (Admin only)' })
  retry(@Param('attachmentId') attachmentId: string) {
    return this.signing.retryAttachment(attachmentId);
  }
}
