export interface PdfSigningJobData {
  attachmentId: string;
  signerId: number;
  signedAt: string; // ISO, instant of the validation
}

export interface SignatureVersion {
  fileId: number;
  fileUrl: string;
  signerId: number;
  signedBy: string;
  signerEmail: string;
  signedAt: string;
  signedHash: string;
}
