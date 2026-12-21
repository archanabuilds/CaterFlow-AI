function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

export function computeOrderOutstanding(order) {
  if (!order || order.orderStatus === 'Cancelled') {
    return 0;
  }
  return round2(Math.max(0, Number(order.quotation || 0) - Number(order.advancePayment || 0)));
}

export function summarizeOrderFinancials(orders = []) {
  const activeOrders = orders.filter((o) => o.orderStatus !== 'Cancelled');
  const quotedAmount = round2(activeOrders.reduce((s, o) => s + Number(o.quotation || 0), 0));
  const recordedRevenue = round2(
    activeOrders.reduce((s, o) => s + Number(o.advancePayment || 0), 0)
  );
  const outstandingPayments = round2(
    activeOrders.reduce((s, o) => s + computeOrderOutstanding(o), 0)
  );

  return {
    activeOrdersCount: activeOrders.length,
    quotedAmount,
    recordedRevenue,
    outstandingPayments,
  };
}
