import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { requireAuth } from '../middleware/auth.js';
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
    { preHandler: [requireAuth] },
    async (request: FastifyRequest) => {
      const q = (request.query || {}) as {
        category?: string;
        level?: string;
        q?: string;
        limit?: string;
      };
      const category = parseCategory(q.category);
      const level = parseLevel(q.level);
      const rawLimit = Number(q.limit || 100);
      const safeLimit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.trunc(rawLimit))) : 100;
      return listSystemLogs({
        category,
        level,
        q: q.q || '',
        limit: safeLimit,
      });
    }
  );

  fastify.delete(
    '/api/system-logs',
    { preHandler: [requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const q = (request.query || {}) as { category?: string };
      const category = parseCategory(q.category);
      clearSystemLogs(category);
      return reply.send({ success: true, category });
    }
  );
}
