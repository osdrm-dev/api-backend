import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from 'prisma/prisma.module';
import { FileStorageModule } from 'src/storage/file.module';
import { PdfLibService } from './pdf-lib.service';
import { PdfSigningService, PDF_SIGNING_QUEUE } from './pdf-signing.service';
import { PdfSigningController } from './pdf-signing.controller';
import { PdfSigningProcessor } from './pdf-signing.processor';

@Module({
  imports: [
    BullModule.registerQueue({ name: PDF_SIGNING_QUEUE }),
    PrismaModule,
    FileStorageModule,
  ],
  controllers: [PdfSigningController],
  providers: [PdfLibService, PdfSigningService, PdfSigningProcessor],
  exports: [PdfSigningService],
})
export class PdfSigningModule {}
