import { AppError } from '../utils/AppError.js';

export function toPaise(rupees) {
  const num = Number(rupees || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPaise(paise) {
  return Math.round(Number(paise || 0)) / 100;
}

function normalizeStr(val) {
  return String(val || '').trim().toLowerCase();
}

export function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

export function validateDiscountRuleFields(rule) {
  if (!rule.name || String(rule.name).trim().length < 2) {
    throw new AppError('Discount rule name must be at least 2 characters', 400, 'VALIDATION_ERROR');
  }
  if (!Number.isInteger(Number(rule.minGuests)) || Number(rule.minGuests) < 1) {
    throw new AppError('Minimum guest count must be a positive integer', 400, 'VALIDATION_ERROR');
  }
  if (rule.maxGuests != null && rule.maxGuests !== '') {
    const maxG = Number(rule.maxGuests);
    if (!Number.isInteger(maxG) || maxG < Number(rule.minGuests)) {
      throw new AppError(
        'Maximum guest count must be greater than or equal to minimum guest count',
        400,
        'VALIDATION_ERROR'
      );
    }
  }
  if (!['percentage', 'fixed_amount'].includes(rule.discountType)) {
    throw new AppError('Discount type must be percentage or fixed_amount', 400, 'VALIDATION_ERROR');
  }
  const valueNum = Number(rule.discountValue);
  if (!Number.isFinite(valueNum) || valueNum <= 0) {
    throw new AppError('Discount value must be greater than 0', 400, 'VALIDATION_ERROR');
  }
  if (rule.discountType === 'percentage' && valueNum > 100) {
    throw new AppError('Percentage discount cannot exceed 100%', 400, 'VALIDATION_ERROR');
  }
  const start = rule.startDate ? String(rule.startDate).trim() : '';
  const end = rule.endDate ? String(rule.endDate).trim() : '';
  if (start && end && start > end) {
    throw new AppError('Discount end date cannot precede start date', 400, 'VALIDATION_ERROR');
  }
}

export function isRuleDateValid(rule, evaluationDate) {
  const checkDate = evaluationDate ? String(evaluationDate).trim().slice(0, 10) : getTodayIsoDate();
  const start = rule.startDate ? String(rule.startDate).trim().slice(0, 10) : '';
  const end = rule.endDate ? String(rule.endDate).trim().slice(0, 10) : '';

  if (start && checkDate < start) return false;
  if (end && checkDate > end) return false;
  return true;
}

export function isRulePackageEligible(rule, pkg) {
  const allowed = Array.isArray(rule.eligiblePackageTypes)
    ? rule.eligiblePackageTypes.map(normalizeStr).filter(Boolean)
    : [];
  if (allowed.length === 0) return true;
  if (!pkg) return false;

  const pkgCandidates = [pkg.id, pkg.foodCategory, pkg.name, pkg.dietaryType]
    .map(normalizeStr)
    .filter(Boolean);

  return allowed.some((entry) => pkgCandidates.includes(entry));
}

export function isRuleEventEligible(rule, eventType) {
  const allowed = Array.isArray(rule.eligibleEventTypes)
    ? rule.eligibleEventTypes.map(normalizeStr).filter(Boolean)
    : [];
  if (allowed.length === 0) return true;

  const evNorm = normalizeStr(eventType);
  if (!evNorm) return false;

  return allowed.some((entry) => evNorm === entry || evNorm.includes(entry));
}

function computeRuleDiscountPaise(rule, eligibleSubtotalPaise) {
  if (!rule || eligibleSubtotalPaise <= 0) return 0;
  let rawPaise = 0;
  if (rule.discountType === 'percentage') {
    rawPaise = Math.round((eligibleSubtotalPaise * Number(rule.discountValue || 0)) / 100);
  } else {
    rawPaise = toPaise(rule.discountValue);
  }
  return Math.max(0, Math.min(rawPaise, eligibleSubtotalPaise));
}

/**
 * Deterministic, integer-paise bulk discount evaluator.
 * Evaluates active rules, respects date/package/event eligibility, prevents rule stacking,
 * resolves overlaps by priority (then highest benefit, then narrower threshold),
 * and clamps final price cleanly to non-negative bounds.
 */
export function evaluateBulkDiscount({
  rules = [],
  guestCount,
  eligibleSubtotal,
  pkg = null,
  eventType = '',
  evaluationDate = null,
}) {
  const guests = Number(guestCount);
  const eligibleSubtotalPaise = Math.max(0, toPaise(eligibleSubtotal));

  if (!Number.isInteger(guests) || guests <= 0 || eligibleSubtotalPaise <= 0) {
    return {
      applied: false,
      rule: null,
      discountLabel: 'No bulk discount applied',
      discountType: null,
      discountValue: 0,
      eligibleSubtotal: fromPaise(eligibleSubtotalPaise),
      discountAmount: 0,
      finalEstimatedAmount: fromPaise(eligibleSubtotalPaise),
      guestCount: Number.isFinite(guests) ? guests : 0,
      evaluatedRulesCount: 0,
    };
  }

  const checkDate = evaluationDate ? String(evaluationDate).trim().slice(0, 10) : getTodayIsoDate();

  const matchingCandidates = (rules || [])
    .filter((rule) => {
      if (!rule || rule.isActive !== true) return false;
      if (guests < Number(rule.minGuests || 0)) return false;
      if (rule.maxGuests != null && guests > Number(rule.maxGuests)) return false;
      if (!isRuleDateValid(rule, checkDate)) return false;
      if (!isRulePackageEligible(rule, pkg)) return false;
      if (!isRuleEventEligible(rule, eventType)) return false;
      return true;
    })
    .map((rule) => ({
      rule,
      discountPaise: computeRuleDiscountPaise(rule, eligibleSubtotalPaise),
    }))
    .filter((c) => c.discountPaise > 0);

  if (matchingCandidates.length === 0) {
    return {
      applied: false,
      rule: null,
      discountLabel: 'No bulk discount applicable',
      discountType: null,
      discountValue: 0,
      eligibleSubtotal: fromPaise(eligibleSubtotalPaise),
      discountAmount: 0,
      finalEstimatedAmount: fromPaise(eligibleSubtotalPaise),
      guestCount: guests,
      evaluatedRulesCount: 0,
    };
  }

  // Resolve overlapping rules cleanly without stacking incompatible discounts
  matchingCandidates.sort((a, b) => {
    const priDiff = Number(b.rule.priority || 0) - Number(a.rule.priority || 0);
    if (priDiff !== 0) return priDiff;
    const amtDiff = b.discountPaise - a.discountPaise;
    if (amtDiff !== 0) return amtDiff;
    return Number(b.rule.minGuests || 0) - Number(a.rule.minGuests || 0);
  });

  const winner = matchingCandidates[0];
  const discountPaise = winner.discountPaise;
  const finalPaise = Math.max(0, eligibleSubtotalPaise - discountPaise);
  const winningRule = winner.rule;

  const discountLabel =
    winningRule.discountType === 'percentage'
      ? `${winningRule.discountValue}% (${winningRule.name})`
      : `₹${Number(winningRule.discountValue).toLocaleString('en-IN')} (${winningRule.name})`;

  return {
    applied: true,
    rule: {
      id: winningRule.id,
      name: winningRule.name,
      discountType: winningRule.discountType,
      discountValue: Number(winningRule.discountValue),
      minGuests: Number(winningRule.minGuests),
      maxGuests: winningRule.maxGuests ?? null,
      priority: Number(winningRule.priority || 0),
    },
    discountLabel,
    discountType: winningRule.discountType,
    discountValue: Number(winningRule.discountValue),
    eligibleSubtotal: fromPaise(eligibleSubtotalPaise),
    discountAmount: fromPaise(discountPaise),
    finalEstimatedAmount: fromPaise(finalPaise),
    guestCount: guests,
    evaluatedRulesCount: matchingCandidates.length,
  };
}
