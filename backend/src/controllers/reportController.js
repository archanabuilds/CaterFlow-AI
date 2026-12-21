import { isDemoMode } from '../config/env.js';
import * as demoRepo from '../demo/demoRepository.js';
import * as analyticsService from '../services/analyticsService.js';
import * as operationsService from '../services/operationsService.js';
import { asyncHandler, sendSuccess } from '../utils/apiResponse.js';

export const getDashboard = asyncHandler(async (req, res) => {
  const data = await analyticsService.getDashboardData(
    req.businessId,
    req.user,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getSummaryReport = asyncHandler(async (req, res) => {
  const report = isDemoMode()
    ? demoRepo.getDemoOperationsSummary(req.businessId)
    : await operationsService.getOperationsSummaryReport(req.businessId);
  return sendSuccess(res, report);
});

export const getActivityLog = asyncHandler(async (req, res) => {
  const logs = isDemoMode()
    ? demoRepo.listDemoCollection('activityLogs', req.businessId).slice(0, 50)
    : await operationsService.listBusinessActivity(req.businessId);
  return sendSuccess(res, logs);
});

export const getDailyReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getDailyReport(
    req.businessId,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getWeeklyReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getWeeklyReport(
    req.businessId,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getMonthlyReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getMonthlyReport(
    req.businessId,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getEventCostReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getEventCostReport(
    req.businessId,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getIngredientUsageReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getIngredientUsageReport(
    req.businessId,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getWastageReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getWastageReport(
    req.businessId,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getProcurementSpendingReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getProcurementSpendingReport(
    req.businessId,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getTaskCompletionReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getTaskCompletionReport(
    req.businessId,
    req.user,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const getPaymentStatusReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getPaymentStatusReport(
    req.businessId,
    req.validatedQuery || req.query
  );
  return sendSuccess(res, data);
});

export const exportOrdersCsv = asyncHandler(async (req, res) => {
  const csv = await analyticsService.exportOrdersCsv(
    req.businessId,
    req.validatedQuery || req.query
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="caterflow-orders-export.csv"');
  return res.status(200).send(csv);
});

export const exportInventoryCsv = asyncHandler(async (req, res) => {
  const csv = await analyticsService.exportInventoryCsv(req.businessId);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="caterflow-inventory-export.csv"');
  return res.status(200).send(csv);
});

export const getPrintableEventReport = asyncHandler(async (req, res) => {
  const data = await analyticsService.getPrintableEventReport(
    req.businessId,
    req.params.id || null,
    req.validatedQuery || req.query
  );
  if (req.query.format === 'html') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(data.html);
  }
  return sendSuccess(res, data);
});

export const getPrintablePurchaseRequest = asyncHandler(async (req, res) => {
  const data = await analyticsService.getPrintablePurchaseRequest(req.businessId, req.params.id);
  if (req.query.format === 'html') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(data.html);
  }
  return sendSuccess(res, data);
});
