import { prisma } from '../config/db.js';

export function logActivity(
  {
    businessId,
    actorId = null,
    actorType = 'user',
    action,
    entityType,
    entityId = null,
    summary,
    metadata = {},
  },
  db = prisma
) {
  return db.activityLog.create({
    data: {
      businessId,
      actorId,
      actorType,
      action,
      entityType,
      entityId,
      summary,
      metadata,
    },
  });
}
