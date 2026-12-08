export interface User { id: string; name: string; role: 'admin' | 'ops' | 'checker' | 'viewer' }
export interface Shop { id: string; name: string; channel: string; legalEntityId: string; warehouseId: string }
export interface Session { user: User; shops: Shop[] }
export interface Line { sourceLineId: string; listingId: string; variantId: string; skuId: string; mappingVersion: number; uom: string; qty: number; netMinor: number; currency: string }
export interface Order {
  id: string; shopId: string; sourceOrderId: string; sourceRevision: number; sourceState: string; orderAt: string; batchId: string;
  version: number; status: string; packageState: string; paymentState: string; holdReason: string;
  reservationId: string; reservationState: string; reservationExpiresAt: string | null; releaseId: string; releaseVersion: number;
  warehouseLocations?: Record<string, string> | null;
  deadlineAt: string; cancelPending: boolean; holdAcknowledged: boolean; lines: Line[];
}
export interface Sku { legalEntityId: string; skuId: string; name: string; uom: string; serialRequired: boolean }
export interface Mapping { shopId: string; listingId: string; variantId: string; skuId: string; mappingVersion: number; effectiveAt: string }
export interface Stock { warehouseId: string; skuId: string; sellablePhysical: number; nonSellablePhysical: number; reserved: number; buffer: number; atp: number; snapshotAt: string }
export interface ImportRow { rowNumber: number; data: Record<string, string>; classification: string; reason: string; orderId?: string }
export interface BatchSummary { id: string; kind: string; source: string; fileName: string; checksum: string; createdAt: string; committedAt: string | null; originalBatchId: string; total: number; accepted: number; duplicate: number; rejected: number; pending: number }
export interface Batch extends BatchSummary { rows: ImportRow[]; rawCsv: string; periodFrom: string; periodTo: string }
export interface Case { id: string; shopId: string; orderId: string; batchId: string; reason: string; owner: string; dueAt: string; status: string; evidence: string; proposedAction: string; verifiedOutcome: string; approvedBy: string; version: number }
export interface Journal { id: string; aggregateId: string; type: string; actor: string; source: string; occurredAt: string; recordedAt: string; version: number; correlationId: string; decision: string; evidence: string }
export interface Settings { mode: string; authority: string; frozen: boolean; version: number; proposedBy: string; checkpoint: string; timezone: string }
export interface Workspace {
  warehouseIntegrationEnabled: boolean;
  shop: Shop; orders: Order[]; skus: Sku[]; mappings: Mapping[]; stocks: Stock[]; batches: BatchSummary[]; cases: Case[];
  events: Journal[]; settings: Settings; users: User[];
  stockEntries: { id: string; orderId: string; skuId: string; action: string; qty: number; at: string; reference: string }[];
  outbox: { id: string; orderId: string; type: string; createdAt: string; status: string; correlationId: string }[];
}
export interface Report { shop: Shop; from: string; to: string; statusFilter: string; timezone: string; snapshotAt: string; definitionVersion: string; orderCount: number; unknownCount: number; unresolvedBatchCount: number; coverage: string; netMinor: number; orders: Order[] }
