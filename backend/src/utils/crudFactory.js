import { prisma } from '../config/db.js';
import { AppError } from './AppError.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(id) {
  return typeof id === 'string' && UUID_REGEX.test(id.trim());
}

export function assertValidUuid(id, label = 'Resource ID') {
  if (!isValidUuid(id)) {
    throw new AppError(`Invalid ${label}`, 400, 'INVALID_ID');
  }
}

export function sanitizeBusinessPayload(payload) {
  if (!payload || typeof payload !== 'object') return {};
  const { businessId: _ignored, id: _ignoredId, _id: _ignoredMongoId, ...clean } = payload;
  return clean;
}

export async function listScopedRecords(modelName, businessId, where = {}, options = {}) {
  const { orderBy = { createdAt: 'desc' }, take = 100, skip = 0, include = undefined } = options;
  return prisma[modelName].findMany({
    where: { ...where, businessId },
    orderBy,
    skip,
    take,
    ...(include ? { include } : {}),
  });
}

export async function getScopedRecordById(
  modelName,
  businessId,
  id,
  label = 'Record',
  include = undefined
) {
  assertValidUuid(id, label);
  const record = await prisma[modelName].findFirst({
    where: { id: id.trim(), businessId },
    ...(include ? { include } : {}),
  });
  if (!record) {
    throw new AppError(`${label} not found`, 404, 'NOT_FOUND');
  }
  return record;
}

export async function createScopedRecord(modelName, businessId, payload) {
  const clean = sanitizeBusinessPayload(payload);
  return prisma[modelName].create({
    data: { ...clean, businessId },
  });
}

export async function updateScopedRecordById(
  modelName,
  businessId,
  id,
  payload,
  label = 'Record'
) {
  assertValidUuid(id, label);
  const clean = sanitizeBusinessPayload(payload);
  const existing = await prisma[modelName].findFirst({
    where: { id: id.trim(), businessId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(`${label} not found`, 404, 'NOT_FOUND');
  }
  return prisma[modelName].update({
    where: { id: existing.id },
    data: clean,
  });
}

export async function deleteScopedRecordById(modelName, businessId, id, label = 'Record') {
  assertValidUuid(id, label);
  const existing = await prisma[modelName].findFirst({
    where: { id: id.trim(), businessId },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError(`${label} not found`, 404, 'NOT_FOUND');
  }
  return prisma[modelName].delete({
    where: { id: existing.id },
  });
}
