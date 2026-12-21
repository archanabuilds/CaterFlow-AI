import { useContext } from 'react';
import { CateringDataContext } from '../context/CateringDataContext';

export function useCateringData() {
  const ctx = useContext(CateringDataContext);
  if (!ctx) {
    throw new Error('useCateringData must be used within a CateringDataProvider');
  }
  return ctx;
}
