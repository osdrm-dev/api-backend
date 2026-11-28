import { Injectable, Inject, HttpStatus } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { PVRepository } from '../../repository/purchase/pv.repository';
import { CreatePVDto } from '../dto/create-pv.dto';
import { UpdatePVDto } from '../dto/update-pv.dto';
import { AddSupplierItemsDto } from '../dto/add-supplier-items.dto';
import {
  AttachmentType,
  PVEvaluationStatus,
  PurchaseStep,
  PurchaseStatus,
  Role,
  SupplierActiveStatus,
} from '@prisma/client';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Logger } from 'winston';
import { assertIsOwningBuyer } from '../../utils/purchase-guards';
import { AppException, ErrorCode } from 'src/common/errors';
import { NotificationService } from 'src/notification/services/nofitication.service';
import { OSDRM_PROCESS_EVENT } from 'src/notification/constants/notification.constants';
import { PVEvaluationService } from './pv-evaluation.service';
import { FileStorageService } from 'src/storage/services/file-storage.service';
import { AuditLogRepository } from 'src/repository/audit/audit-log.repository';
import { buildPVPdf } from './pv-pdf.builder';

@Injectable()
export class PVService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pvRepository: PVRepository,
    private readonly pvEvaluationService: PVEvaluationService,
    private readonly notificationService: NotificationService,
    private readonly fileStorage: FileStorageService,
    private readonly auditLog: AuditLogRepository,
    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,
  ) {}

  private buildSupplierData(supplier: any) {
    return {
      order: supplier.order,
      name: supplier.name,
      rang: supplier.rang,
      ...(supplier.supplierId && {
        supplier: { connect: { id: supplier.supplierId } },
      }),
      offreFinanciere: supplier.offreFinanciere,
      items: supplier.items
        ? {
            create: supplier.items.map((item: any) => ({
              purchaseItemId: item.purchaseItemId,
              designation: item.designation,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              amount: item.quantity * item.unitPrice,
              disponibilite: item.disponibilite,
            })),
          }
        : undefined,
    };
  }

  private async validateSuppliers(suppliers: any[]) {
    for (const supplier of suppliers) {
      if (supplier.supplierId) {
        const existing = await this.prisma.supplier.findUnique({
          where: { id: supplier.supplierId },
        });
        if (!existing) {
          throw new AppException(
            HttpStatus.NOT_FOUND,
            ErrorCode.NOT_FOUND,
            `Supplier ${supplier.supplierId} not found`,
          );
        }
        if (existing.activeStatus != SupplierActiveStatus.ACTIVE) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.PURCHASE_PV_SUPPLIER_INACTIVE,
            `Supplier ${existing.name} is not active`,
            { params: { name: existing.name } },
          );
        }
      }
    }
  }

  async createPV(purchaseId: string, userId: number, dto: CreatePVDto) {
    const purchase = await this.prisma.purchase.findUnique({
      where: { id: purchaseId },
      include: { pv: true },
    });

    if (!purchase)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Purchase not found',
      );

    assertIsOwningBuyer(purchase, userId);

    if (purchase.currentStep !== PurchaseStep.PV) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_NOT_AT_STEP_PV,
        'Purchase is not at step PV',
      );
    }

    if (purchase.status !== PurchaseStatus.PUBLISHED) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_NOT_PUBLISHED,
        'Purchase must be PUBLISHED',
      );
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role !== Role.ACHETEUR) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.PURCHASE_BUYER_ONLY,
        'Only a buyer can perform this action',
      );
    }

    if (purchase.pv) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_PV_ALREADY_EXISTS,
        'A PV already exists for this purchase',
      );
    }

    await this.validateSuppliers(dto.suppliers);

    const pv = await this.pvRepository.create({
      purchase: { connect: { id: purchaseId } },
      evaluateur: dto.evaluateur,
      dateEvaluation: dto.dateEvaluation ? new Date(dto.dateEvaluation) : null,
      natureObjet: dto.natureObjet,
      decisionFinale: dto.decisionFinale,
      suppliers: {
        create: dto.suppliers.map((s) => this.buildSupplierData(s)),
      },
    });

    this.logger.info('PV créé', { pvId: pv.id, purchaseId, userId });

    return { ...pv, message: 'PV cree avec succes' };
  }

  async updatePV(purchaseId: string, userId: number, dto: UpdatePVDto) {
    const purchase = await this.prisma.purchase.findUnique({
      where: { id: purchaseId },
      include: {
        pv: { include: { suppliers: { select: { supplierId: true } } } },
      },
    });

    if (!purchase)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Purchase not found',
      );
    if (!purchase.pv)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'PV not found for this purchase',
      );

    assertIsOwningBuyer(purchase, userId);

    if (purchase.status !== PurchaseStatus.PUBLISHED) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_PV_LOCKED,
        'PV can no longer be modified because it was already submitted',
      );
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role !== Role.ACHETEUR) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.PURCHASE_BUYER_ONLY,
        'Only a buyer can perform this action',
      );
    }

    let suppliersChanged = false;
    const newIds = (dto.suppliers ?? []).map((s) => s.supplierId);
    if (dto.suppliers?.length === 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_PV_NO_SUPPLIER,
        'A PV must keep at least one supplier',
      );
    }
    if (dto.suppliers) {
      await this.validateSuppliers(dto.suppliers);
      const oldIds = new Set(purchase.pv.suppliers.map((s) => s.supplierId));
      suppliersChanged =
        oldIds.size !== new Set(newIds).size ||
        newIds.some((id) => !oldIds.has(id));
      await this.pvRepository.deleteSuppliersById(purchase.pv.id);
    }

    const pv = await this.pvRepository.update({
      where: { id: purchase.pv.id },
      data: {
        evaluateur: dto.evaluateur,
        dateEvaluation: dto.dateEvaluation
          ? new Date(dto.dateEvaluation)
          : undefined,
        natureObjet: dto.natureObjet,
        decisionFinale: dto.decisionFinale,
        suppliers: dto.suppliers
          ? { create: dto.suppliers.map((s) => this.buildSupplierData(s)) }
          : undefined,
      },
    });

    if (suppliersChanged) {
      await this.pvEvaluationService.resetAfterSupplierChange(pv.id, newIds);
      await this.pvEvaluationService.freezeEvaluators(purchaseId);
      try {
        await this.requestEvaluations(purchaseId);
      } catch (error) {
        this.logger.warn('PV evaluation notifications failed', {
          purchaseId,
          error: (error as Error).message,
        });
      }
    }

    this.logger.info('PV mis à jour', { pvId: pv.id, purchaseId, userId });

    return { ...pv, message: 'PV mis a jour avec succes' };
  }

  private async requestEvaluations(purchaseId: string) {
    const { reference, users } =
      await this.pvEvaluationService.getExpectedEvaluatorUsers(purchaseId);
    for (const { email } of users) {
      if (!email) continue;
      try {
        await this.notificationService.stopActiveReminders(purchaseId, email);
        await this.notificationService.createNotification(
          OSDRM_PROCESS_EVENT.PV_EVALUATION_REQUESTED,
          [email],
          purchaseId,
          { reference },
          true,
        );
      } catch (error) {
        this.logger.warn('PV evaluation notification failed', {
          purchaseId,
          email,
          error: (error as Error).message,
        });
      }
    }
  }

  /** Snapshot of the PV grid as a PDF attachment; replaces any previous one. */
  private async generatePvAttachment(purchase: any, userId: number) {
    const purchaseId: string = purchase.id;
    try {
      const pv = purchase.pv;
      const buffer = await buildPVPdf({
        reference: purchase.reference,
        year: purchase.year != null ? String(purchase.year) : null,
        site: purchase.site ?? null,
        chronoNumber: null, // no backend equivalent
        sequentialNumber: purchase.sequentialNumber ?? null,
        natureObjet: pv.natureObjet,
        dateEvaluation: pv.dateEvaluation,
        decisionFinale: pv.decisionFinale,
        suppliers: pv.suppliers.map((s: any) => ({
          supplierId: s.supplierId,
          name: s.name ?? '',
          rang: s.rang,
          offreFinanciere:
            s.offreFinanciere != null ? Number(s.offreFinanciere) : null,
          items: s.items.map((i: any) => ({
            designation: i.designation,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            amount: i.amount,
            isSelected: i.isSelected,
          })),
        })),
        evaluations: (pv.evaluations ?? []).map((e: any) => ({
          evaluatorName: e.user.name,
          answers: e.answers ?? {},
          criteriaComments: e.criteriaComments ?? {},
        })),
      });
      const fileName = `PV-${purchase.reference}.pdf`;
      const file = await this.fileStorage.upload(
        {
          buffer,
          originalname: fileName,
          mimetype: 'application/pdf',
          size: buffer.length,
          encoding: '7bit',
        } as any,
        { userId, skipOptimization: true },
      );
      await this.prisma.$transaction(async (tx) => {
        await tx.attachment.deleteMany({
          where: { purchaseId, type: AttachmentType.PV },
        });
        await tx.attachment.create({
          data: {
            purchaseId,
            fileId: file.id,
            type: AttachmentType.PV,
            fileName,
            fileUrl: file.url,
            fileSize: file.size,
            mimeType: 'application/pdf',
            description: 'PV généré par le système',
            uploadedBy: 'Système',
          },
        });
      });
      const generation =
        (await this.auditLog.count({
          action: 'PV_PDF_GENERATED',
          resourceId: purchaseId,
        })) + 1;
      await this.auditLog.createValidationLog({
        userId,
        action: 'PV_PDF_GENERATED',
        purchaseId,
        details: { fileId: file.id, hash: file.checksum, generation },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`PV PDF generation failed for ${purchaseId}`, {
        error: message,
      });
      await this.auditLog
        .createValidationLog({
          userId,
          action: 'PV_PDF_FAILED',
          purchaseId,
          details: { error: message },
        })
        .catch(() => undefined);
      throw new AppException(
        HttpStatus.INTERNAL_SERVER_ERROR,
        ErrorCode.PURCHASE_PV_PDF_FAILED,
        'PV PDF generation failed',
      );
    }
  }

  async submitPV(purchaseId: string, userId: number) {
    const purchase = await this.prisma.purchase.findUnique({
      where: { id: purchaseId },
      include: {
        pv: {
          include: {
            suppliers: { include: { items: true }, orderBy: { order: 'asc' } },
            evaluations: {
              where: { status: { not: PVEvaluationStatus.DRAFT } },
              include: { user: { select: { name: true } } },
            },
          },
        },
        items: true,
      },
    });

    if (!purchase)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Purchase not found',
      );
    if (!purchase.pv)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'PV not found for this purchase',
      );

    if (purchase.status !== PurchaseStatus.PUBLISHED) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_PV_LOCKED,
        'PV can no longer be modified because it was already submitted',
      );
    }

    if (purchase.pv.suppliers.length === 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_PV_NO_SUPPLIER,
        'Add at least one supplier before submitting the PV',
      );
    }

    await this.pvEvaluationService.assertAllDone(purchaseId);

    await this.generatePvAttachment(purchase, userId);

    const totalAmount = purchase.items.reduce(
      (sum, item) => sum + Number(item.amount),
      0,
    );

    await this.prisma.purchase.update({
      where: { id: purchaseId },
      data: { status: PurchaseStatus.PENDING_APPROVAL },
    });

    const workflow = await this.prisma.validationWorkflow.findFirst({
      where: {
        purchaseId,
        step: PurchaseStep.PV,
      },
      include: {
        validators: {
          orderBy: { order: 'asc' },
        },
      },
    });

    this.logger.info('PV soumis pour validation', {
      pvId: purchase.pv.id,
      purchaseId,
      userId,
    });

    return {
      ...purchase.pv,
      message: 'PV soumis pour validation',
      validators: workflow?.validators || [],
      totalAmount,
    };
  }

  async getPV(purchaseId: string) {
    const pv = await this.pvRepository.findByPurchaseId(purchaseId);
    if (!pv)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'PV not found for this purchase',
      );
    return pv;
  }

  async addSupplierItems(
    purchaseId: string,
    supplierId: string,
    userId: number,
    dto: AddSupplierItemsDto,
  ) {
    const purchase = await this.prisma.purchase.findUnique({
      where: { id: purchaseId },
      include: { pv: { include: { suppliers: true } } },
    });

    if (!purchase)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Purchase not found',
      );
    if (!purchase.pv)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'PV not found for this purchase',
      );

    if (purchase.status !== PurchaseStatus.PUBLISHED) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_PV_LOCKED,
        'PV can no longer be modified because it was already submitted',
      );
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role !== Role.ACHETEUR) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.PURCHASE_BUYER_ONLY,
        'Only a buyer can perform this action',
      );
    }

    const supplier = purchase.pv.suppliers.find((s) => s.id === supplierId);
    if (!supplier) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Supplier not found in PV',
      );
    }

    await this.prisma.pVSupplierItem.deleteMany({
      where: { supplierId: supplierId },
    });

    const items = await Promise.all(
      dto.items.map((item) =>
        this.prisma.pVSupplierItem.create({
          data: {
            supplierId: supplierId,
            purchaseItemId: item.purchaseItemId,
            designation: item.designation,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            amount: item.quantity * item.unitPrice,
            disponibilite: item.disponibilite,
          },
        }),
      ),
    );

    this.logger.info('Articles ajoutés au fournisseur PV', {
      pvId: purchase.pv.id,
      supplierId,
      itemsCount: items.length,
      userId,
    });

    return {
      supplierId,
      items,
      message: 'Articles ajoutes au fournisseur avec succes',
    };
  }

  async selectSupplierItems(
    purchaseId: string,
    supplierId: string,
    userId: number,
    itemIds: string[],
  ) {
    const purchase = await this.prisma.purchase.findUnique({
      where: { id: purchaseId },
      include: {
        pv: {
          include: {
            suppliers: {
              include: { items: true },
            },
          },
        },
      },
    });

    if (!purchase)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Purchase not found',
      );
    if (!purchase.pv)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'PV not found for this purchase',
      );

    if (purchase.status !== PurchaseStatus.PUBLISHED) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_PV_LOCKED,
        'PV can no longer be modified because it was already submitted',
      );
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.role !== Role.ACHETEUR) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.PURCHASE_BUYER_ONLY,
        'Only a buyer can perform this action',
      );
    }

    const supplier = purchase.pv.suppliers.find((s) => s.id === supplierId);
    if (!supplier) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Supplier not found in PV',
      );
    }

    const supplierItemIds = supplier.items.map((item) => item.id);
    const invalidIds = itemIds.filter((id) => !supplierItemIds.includes(id));
    if (invalidIds.length > 0) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.PURCHASE_PV_ITEMS_NOT_FOUND,
        `Items not found for this supplier: ${invalidIds.join(', ')}`,
      );
    }

    // Déselectionner tous les articles de ce fournisseur
    await this.prisma.pVSupplierItem.updateMany({
      where: { supplierId },
      data: { isSelected: false },
    });

    // Sélectionner les articles spécifiés
    await this.prisma.pVSupplierItem.updateMany({
      where: {
        id: { in: itemIds },
        supplierId,
      },
      data: { isSelected: true },
    });

    const updatedSupplier = await this.prisma.pVSupplier.findUnique({
      where: { id: supplierId },
      include: { items: true },
    });

    if (!updatedSupplier) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Supplier not found in PV',
      );
    }

    this.logger.info('Articles sélectionnés pour le fournisseur', {
      pvId: purchase.pv.id,
      supplierId,
      selectedCount: itemIds.length,
      userId,
    });

    return {
      supplierId,
      selectedItems: updatedSupplier.items.filter((item) => item.isSelected),
      message: 'Articles selectionnes avec succes',
    };
  }

  async getSelectedItems(purchaseId: string) {
    const pv = await this.pvRepository.findByPurchaseId(purchaseId);
    if (!pv)
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'PV not found for this purchase',
      );

    const suppliersWithItems = pv.suppliers.map((supplier) => {
      const allItems = supplier.items.map((item) => ({
        id: item.id,
        purchaseItemId: item.purchaseItemId,
        designation: item.designation,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        amount: item.amount,
        disponibilite: item.disponibilite,
        isSelected: item.isSelected,
      }));

      const selectedItems = allItems.filter((item) => item.isSelected);
      const totalAmount = selectedItems.reduce(
        (sum, item) => sum + Number(item.amount),
        0,
      );

      return {
        supplierId: supplier.supplierId,
        pvSupplierId: supplier.id,
        supplierName: supplier.name || supplier.supplier?.name,
        supplierDetails: supplier.supplier
          ? {
              nif: supplier.supplier.nif,
              stat: supplier.supplier.stat,
              address: supplier.supplier.address,
              phone: supplier.supplier.phone,
              email: supplier.supplier.email,
              region: supplier.supplier.region,
            }
          : null,
        allItems,
        selectedItems,
        selectedCount: selectedItems.length,
        totalAmount,
      };
    });

    const totalSelected = suppliersWithItems.reduce(
      (sum, supplier) => sum + supplier.selectedCount,
      0,
    );

    const grandTotal = suppliersWithItems.reduce(
      (sum, supplier) => sum + supplier.totalAmount,
      0,
    );

    return {
      purchaseId,
      pvId: pv.id,
      evaluateur: pv.evaluateur,
      dateEvaluation: pv.dateEvaluation,
      decisionFinale: pv.decisionFinale,
      suppliers: suppliersWithItems,
      totalSelected,
      grandTotal,
      message: `${totalSelected} article(s) selectionne(s) sur ${suppliersWithItems.reduce((sum, s) => sum + s.allItems.length, 0)} article(s) au total`,
    };
  }
}
