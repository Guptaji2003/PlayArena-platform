import { apiRequest } from './client';
import { AuditEvent, Pagination } from '../types/models';

export interface AuditFilters {
  page?: number;
  limit?: number;
  action?: string;
  actorId?: string;
  entityType?: string;
  entityId?: string;
  dateFrom?: string;
  dateTo?: string;
}

export async function listAuditLogsApi(filters: AuditFilters = {}) {
  const res = await apiRequest<{ events: AuditEvent[]; pagination: Pagination }>(
    '/admin/audit-logs',
    { query: { ...filters } }
  );
  return res.data;
}
