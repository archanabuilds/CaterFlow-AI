import React from 'react';

export function DietaryIndicator({ isVegetarian, dietaryType, showLabel = true, size = 'sm' }) {
  const normalizedType = dietaryType
    ? String(dietaryType).toLowerCase()
    : isVegetarian
      ? 'veg'
      : 'non_veg';

  if (normalizedType === 'mixed') {
    return (
      <span
        className={`cp-diet cp-diet--mixed cp-diet--${size}`}
        aria-label="Customizable Veg and Non-Veg"
      >
        <span className="cp-diet__box cp-diet__box--veg" aria-hidden="true">
          <span className="cp-diet__dot cp-diet__dot--veg" />
        </span>
        <span className="cp-diet__box cp-diet__box--nonveg" aria-hidden="true">
          <span className="cp-diet__dot cp-diet__dot--nonveg" />
        </span>
        {showLabel && <span className="cp-diet__label">Veg &amp; Non-Veg</span>}
      </span>
    );
  }

  const isVeg = normalizedType === 'veg' || isVegetarian === true;

  return (
    <span
      className={`cp-diet ${isVeg ? 'cp-diet--veg' : 'cp-diet--nonveg'} cp-diet--${size}`}
      aria-label={isVeg ? 'Vegetarian' : 'Non-Vegetarian'}
    >
      <span
        className={`cp-diet__box ${isVeg ? 'cp-diet__box--veg' : 'cp-diet__box--nonveg'}`}
        aria-hidden="true"
      >
        <span
          className={`cp-diet__dot ${isVeg ? 'cp-diet__dot--veg' : 'cp-diet__dot--nonveg'}`}
        />
      </span>
      {showLabel && <span className="cp-diet__label">{isVeg ? 'Pure Veg' : 'Non-Veg'}</span>}
    </span>
  );
}
