import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';
import {
  createScopedRecord,
  deleteScopedRecordById,
  getScopedRecordById,
  listScopedRecords,
  updateScopedRecordById,
} from '../utils/crudFactory.js';

export function createScopedCrudControllers(modelName, label) {
  return {
    list: asyncHandler(async (req, res) => {
      const records = await listScopedRecords(modelName, req.businessId);
      return sendSuccess(res, records);
    }),
    getOne: asyncHandler(async (req, res) => {
      const record = await getScopedRecordById(modelName, req.businessId, req.params.id, label);
      return sendSuccess(res, record);
    }),
    create: asyncHandler(async (req, res) => {
      const created = await createScopedRecord(modelName, req.businessId, req.body);
      return sendSuccess(res, created, { statusCode: 201, message: `${label} created` });
    }),
    update: asyncHandler(async (req, res) => {
      const updated = await updateScopedRecordById(
        modelName,
        req.businessId,
        req.params.id,
        req.body,
        label
      );
      return sendSuccess(res, updated, { message: `${label} updated` });
    }),
    remove: asyncHandler(async (req, res) => {
      await deleteScopedRecordById(modelName, req.businessId, req.params.id, label);
      return sendSuccess(res, { id: req.params.id }, { message: `${label} deleted` });
    }),
  };
}
