import type { Bbox, ExtractedClaim, LineCategory, PageType } from "@starr/contracts";
import type { LlmAdapter, LlmCall } from "@starr/llm";

export interface ExtractionFile {
  fileId: string;
  fileName: string;
  bytes: Uint8Array;
}

export interface PageImage {
  /** JPEG, upright, long side capped. */
  jpeg: Uint8Array;
  width: number;
  height: number;
  perceptualHash: string;
}

export interface OcrWord {
  text: string;
  /** Words of one printed row share this key. */
  lineKey: string;
  bbox: Bbox;
}

export interface Printed<T> {
  value: T;
  quote: string;
  translation: string | null;
}

export interface ReadLine {
  description: string;
  amount: number;
  quantity: number | null;
  rate: number | null;
  category: LineCategory;
  quote: string;
  translation: string | null;
}

export interface ReadFields {
  patientName?: Printed<string>;
  patientAge?: Printed<number>;
  policyNumber?: Printed<string>;
  hospitalName?: Printed<string>;
  billNumber?: Printed<string>;
  billDate?: Printed<string>;
  admissionDate?: Printed<string>;
  dischargeDate?: Printed<string>;
  diagnosis?: Printed<string>;
  procedureName?: Printed<string>;
  dayCare?: Printed<boolean>;
  statedTotal?: Printed<number>;
}

/** The bill's "Room:" header, which says what the bare "Room rent" row is. */
export interface RoomHeader {
  icu: boolean;
  rate: number | null;
  days: number | null;
}

/** What one model call read from one page, normalised. */
export interface PageReading {
  pageType: PageType;
  /** "Page 2 of 3" as printed gives 2. */
  printedPageNumber: number | null;
  room: RoomHeader | null;
  fields: ReadFields;
  lines: ReadLine[];
}

export interface ExtractedPage {
  fileId: string;
  fileName: string;
  /** 1-based page number inside the file. */
  pageNumber: number;
  image: PageImage;
  pageType: PageType;
  /** Set when this page repeats another page of the claim and is not counted. */
  duplicateOf: { fileId: string; pageNumber: number } | null;
  /** The reading used for the claim; null when no model could read the page. */
  reading: PageReading | null;
  readBy: string | null;
  ocr: OcrWord[];
}

export type WarningCode =
  | "file_unreadable"
  | "page_unread"
  | "ocr_unavailable"
  | "repeated_page"
  | "total_mismatch"
  | "line_arithmetic"
  | "amount_unconfirmed"
  | "reads_disagree"
  | "document_conflict"
  | "field_missing"
  | "escalation_unavailable";

export interface ExtractionWarning {
  code: WarningCode;
  /** Never contains document text. */
  message: string;
  fileId?: string;
  pageNumber?: number;
}

export interface ExtractionProgress {
  step: "rasterize" | "read" | "verify" | "merge" | "done";
  percent: number;
}

export interface ExtractClaimInput {
  files: ExtractionFile[];
  llm: LlmAdapter;
  onProgress?: (progress: ExtractionProgress) => void | Promise<void>;
  onLlmCall?: (call: LlmCall) => void;
  /** Page reads in flight at once. */
  concurrency?: number;
  /** Total time for stronger models per re-read page. */
  escalationMs?: number;
  /** Test seams; default to poppler/sharp and the tesseract CLI. */
  rasterize?: (file: ExtractionFile) => Promise<PageImage[]>;
  ocr?: (image: PageImage) => Promise<OcrWord[]>;
}

export interface ExtractionResult {
  pages: ExtractedPage[];
  claim: ExtractedClaim;
  warnings: ExtractionWarning[];
}
