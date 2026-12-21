import { AppError } from './AppError.js';

const WEIGHT_TO_GRAMS = {
  mg: 0.001,
  g: 1,
  gram: 1,
  grams: 1,
  kg: 1000,
  kgs: 1000,
  kilogram: 1000,
  kilograms: 1000,
};

const VOLUME_TO_ML = {
  ml: 1,
  milliliter: 1,
  milliliters: 1,
  l: 1000,
  liter: 1000,
  liters: 1000,
  litre: 1000,
  litres: 1000,
};

const PIECES_UNITS = new Set(['pc', 'pcs', 'piece', 'pieces', 'unit', 'units', 'nos', 'no']);

export function getUnitFamily(rawUnit) {
  const key = String(rawUnit || '').trim().toLowerCase();
  if (WEIGHT_TO_GRAMS[key] !== undefined) return 'weight';
  if (VOLUME_TO_ML[key] !== undefined) return 'volume';
  if (PIECES_UNITS.has(key)) return 'pieces';
  return `custom:${key}`;
}

export function normalizeQuantityUnit(quantity, rawUnit) {
  const unitKey = String(rawUnit || '').trim().toLowerCase();
  if (WEIGHT_TO_GRAMS[unitKey] !== undefined) {
    return {
      family: 'weight',
      baseUnit: 'g',
      baseQuantity: quantity * WEIGHT_TO_GRAMS[unitKey],
    };
  }
  if (VOLUME_TO_ML[unitKey] !== undefined) {
    return {
      family: 'volume',
      baseUnit: 'ml',
      baseQuantity: quantity * VOLUME_TO_ML[unitKey],
    };
  }
  if (PIECES_UNITS.has(unitKey)) {
    return {
      family: 'pieces',
      baseUnit: 'pcs',
      baseQuantity: quantity,
    };
  }
  return {
    family: `custom:${unitKey}`,
    baseUnit: String(rawUnit || '').trim(),
    baseQuantity: quantity,
  };
}

export function formatNormalizedUnit(family, baseUnit, baseQuantity) {
  if (family === 'weight') {
    if (baseQuantity >= 1000) {
      return { quantity: Math.round((baseQuantity / 1000) * 1000) / 1000, unit: 'kg' };
    }
    return { quantity: Math.round(baseQuantity * 100) / 100, unit: 'g' };
  }
  if (family === 'volume') {
    if (baseQuantity >= 1000) {
      return { quantity: Math.round((baseQuantity / 1000) * 1000) / 1000, unit: 'L' };
    }
    return { quantity: Math.round(baseQuantity * 100) / 100, unit: 'ml' };
  }
  if (family === 'pieces') {
    return { quantity: Math.round(baseQuantity * 1000) / 1000, unit: 'pcs' };
  }
  return { quantity: Math.round(baseQuantity * 1000) / 1000, unit: baseUnit };
}

export function convertQuantity(quantity, fromUnit, toUnit) {
  const fromNorm = normalizeQuantityUnit(Number(quantity), fromUnit);
  const toNorm = normalizeQuantityUnit(1, toUnit);

  if (fromNorm.family !== toNorm.family) {
    throw new AppError(
      `Incompatible units: cannot convert "${fromUnit}" to "${toUnit}"`,
      400,
      'INCOMPATIBLE_UNITS'
    );
  }

  if (fromNorm.family === 'pieces') {
    return Math.round(fromNorm.baseQuantity * 1000) / 1000;
  }

  return Math.round((fromNorm.baseQuantity / toNorm.baseQuantity) * 10000) / 10000;
}
