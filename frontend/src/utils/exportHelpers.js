export function triggerBlobDownload(blobData, filename) {
  const blob =
    blobData instanceof Blob
      ? blobData
      : new Blob([blobData], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function openPrintableHtml(htmlContent, fallbackTitle = 'CaterFlow Print View') {
  const printWindow = window.open('', '_blank', 'noopener,noreferrer');
  if (!printWindow) {
    return false;
  }
  printWindow.document.open();
  printWindow.document.write(htmlContent || `<html><head><title>${fallbackTitle}</title></head><body></body></html>`);
  printWindow.document.close();
  printWindow.focus();
  return true;
}
