export type DocumentKind = 'pdf' | 'spreadsheet';

export interface LibraryDocument {
  id: string;
  name: string;
  filePath: string;
  kind: DocumentKind;
  sizeBytes: number;
  tags: string[];
  locked: boolean;
  addedAt: number;
  lastOpenedAt: number | null;
}

export interface OpenedDocumentBuffer {
  doc: LibraryDocument;
  bytes: Uint8Array;
}

export interface AutofillProfile {
  id: string;
  label: string;
  fullName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  username: string;
  website: string;
  updatedAt: number;
}

export type AutofillProfileInput = Omit<AutofillProfile, 'id' | 'updatedAt'>;

export interface AutofillUndoEntry {
  selector: string;
  previousValue: string;
  fieldKey: string;
}

export interface AutofillActionResult {
  ok: boolean;
  filledCount: number;
  matchedFields: string[];
  canUndo: boolean;
  message: string;
}

export interface MinimapHeading {
  text: string;
  ratio: number; // 0..1 vertical position
  level: number;
}

export interface MinimapSnapshot {
  scrollHeight: number;
  viewportHeight: number;
  scrollTop: number;
  progress: number;
  headings: MinimapHeading[];
}

export interface KinesisExtrasAPI {
  docs: {
    list(): Promise<LibraryDocument[]>;
    pickAndAdd(): Promise<{ ok: boolean; cancelled?: boolean; doc?: LibraryDocument; bytes?: Uint8Array; error?: string }>;
    readBuffer(docId: string): Promise<{ ok: boolean; doc?: LibraryDocument; bytes?: Uint8Array; error?: string }>;
    readChunk(docId: string, begin: number, end: number): Promise<{ ok: boolean; chunk?: Uint8Array; totalBytes?: number; error?: string }>;
    updateTags(docId: string, tags: string[]): Promise<LibraryDocument[]>;
    setLocked(docId: string, locked: boolean): Promise<LibraryDocument[]>;
    remove(docId: string): Promise<LibraryDocument[]>;
  };
  autofill: {
    listProfiles(): Promise<AutofillProfile[]>;
    saveProfile(input: AutofillProfileInput & { id?: string }): Promise<AutofillProfile[]>;
    deleteProfile(id: string): Promise<AutofillProfile[]>;
    fillActivePage(profileId: string): Promise<AutofillActionResult>;
    undoLastFill(): Promise<AutofillActionResult>;
    canUndo(): Promise<boolean>;
    getKeyBackend(): Promise<string>;
  };
  pageNav: {
    toggleLinkHints(): Promise<{ ok: boolean; count: number }>;
    getMinimap(): Promise<MinimapSnapshot | null>;
    scrollToRatio(ratio: number): Promise<void>;
    toggleReadingMode(): Promise<void>;
  };
}
