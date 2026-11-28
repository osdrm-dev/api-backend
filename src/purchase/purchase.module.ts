import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PurchaseValidationModule } from '../purchaseValidation/purchase.module';
import { BudgetModule } from '../budget/budget.module';
import { PdfSigningModule } from '../pdf-signing/pdf-signing.module';
import { FileStorageModule } from 'src/storage/file.module';

import { PurchaseController } from './controllers/purchase.controller';
import { QuotationController } from './controllers/quotation.controller';
import { DerogationController } from './controllers/derogation.controller';
import { PVController } from './controllers/pv.controller';
import { AttachmentController } from './controllers/attachment.controller';
import { BCController } from './controllers/bc.controller';
import {
  BRController,
  InvoiceController,
  DAPController,
  ProofOfPaymentController,
} from './controllers/step.controller';

import { PurchaseService } from './services/purchase.service';
import { PVService } from './services/pv.service';
import { QuotationService } from './services/quotation.service';
import { DerogationService } from './services/derogation.service';
import { WorkflowService } from './services/workflow.service';
import { AttachmentService } from './services/attachment.service';
import { SubmitService } from './services/submit.service';
import { BCService } from './services/bc.service';
import { DocumentStepService } from 'src/purchase/services/step.service';
import { PVEvaluationController } from './controllers/pv-evaluation.controller';
import { PendingPVEvaluationController } from './controllers/pending-pv-evaluation.controller';
import { PVEvaluationService } from './services/pv-evaluation.service';
import { NotificationModule } from '../notification/notification.module';
import { AuditLogRepository } from '../repository/audit/audit-log.repository';
import { PVRepository } from '../repository/purchase/pv.repository';

@Module({
  imports: [
    PrismaModule,
    PurchaseValidationModule,
    BudgetModule,
    PdfSigningModule,
    NotificationModule,
    FileStorageModule,
  ],
  controllers: [
    PurchaseController,
    QuotationController,
    DerogationController,
    PVController,
    PVEvaluationController,
    PendingPVEvaluationController,
    AttachmentController,
    BCController,
    BRController,
    InvoiceController,
    DAPController,
    ProofOfPaymentController,
  ],
  providers: [
    PurchaseService,
    QuotationService,
    DerogationService,
    WorkflowService,
    PVService,
    PVEvaluationService,
    PVRepository,
    AuditLogRepository,
    AttachmentService,
    SubmitService,
    BCService,
    DocumentStepService,
  ],
  exports: [
    PurchaseService,
    QuotationService,
    DerogationService,
    WorkflowService,
    PVService,
    PVEvaluationService,
  ],
})
export class PurchaseModule {}
