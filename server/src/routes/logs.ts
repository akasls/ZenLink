import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { requireAdmin } from '../middleware/auth.js';
import {
  listSystemLogs,
  clearSystemLogs,
  type SystemLogCategory,
  type SystemLogLevel,
} from '../services/system-log-service.js';

function parseCategory(raw: unknown): SystemLogCategory {
  if (raw === 'push' || raw === 'runtime' || raw === 'security') return raw;
  return 'push';
}

function parseLevel(raw: unknown): 'all' | SystemLogLevel {
  if (raw === 'info' || raw === 'warn' || raw === 'error') return raw;
  return 'all';
}

export default async function logsRoutes(fastify: FastifyInstance): Promise<void> {
  fastify.get(
    '/api/system-logs',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest) => {
      const q = (request.query || {}) as {
        category?: string;
        level?: string;
        q?: string;
        limit?: string;
        offset?: string;
      };
      const category = parseCategory(q.category);
      const level = parseLevel(q.level);
      const rawLimit = q.limit !== undefined && String(q.limit).trim() !== '' ? Number(q.limit) : 100;
      const safeLimit = Number.isFinite(rawLimit) ? Math.min(300, Math.max(1, Math.trunc(rawLimit))) : 100;
      const rawOffset = q.offset !== undefined && String(q.offset).trim() !== '' ? Number(q.offset) : 0;
      const safeOffset = Number.isFinite(rawOffset) ? Math.min(300, Math.max(0, Math.trunc(rawOffset))) : 0;
      return listSystemLogs({
        category,
        level,
        q: String(q.q || '').slice(0, 100),
        limit: safeLimit,
        offset: safeOffset,
      });
    }
  );

  fastify.delete(
    '/api/system-logs',
    { preHandler: [requireAdmin] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const q = (request.query || {}) as { category?: string };
      const category = parseCategory(q.category);
      clearSystemLogs(category);
      return reply.send({ success: true, category });
    }
  );
}
