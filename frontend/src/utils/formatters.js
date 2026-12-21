export function formatCurrency(amount, currency = 'INR') {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(num);
}

export function formatDate(dateStr) {
  if (!dateStr) return '—';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function getStatusBadgeVariant(status) {
  const normalized = String(status || '').toLowerCase();
  if (
    [
      'confirmed',
      'ready',
      'completed',
      'paid',
      'approved',
      'received',
      'active',
      'available',
      'in_stock',
    ].includes(normalized)
  ) {
    return 'success';
  }
  if (
    [
      'quotation',
      'preparing',
      'partially received',
      'in progress',
      'in_prep',
      'in_progress',
      'partial',
      'pending approval',
      'pending_approval',
      'review',
      'busy',
      'low_stock',
    ].includes(normalized)
  ) {
    return 'warning';
  }
  if (
    ['cancelled', 'rejected', 'overdue', 'critical', 'unpaid', 'blocked', 'on_leave'].includes(
      normalized
    )
  ) {
    return 'danger';
  }
  if (['enquiry', 'ordered', 'pending', 'scheduled', 'todo', 'draft'].includes(normalized)) {
    return 'info';
  }
  return 'neutral';
}

export function formatLabel(value) {
  return String(value || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}
