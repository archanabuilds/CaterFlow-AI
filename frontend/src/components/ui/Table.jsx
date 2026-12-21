import EmptyState from './EmptyState';
import ErrorState from './ErrorState';
import { SkeletonTableRows } from './Skeleton';
import './ui.css';

export default function Table({
  columns = [],
  data = [],
  keyField = 'id',
  loading = false,
  error = '',
  onRetry = null,
  emptyTitle = 'No records available',
  emptyDescription = 'Records will appear here once added.',
  onRowClick = null,
}) {
  if (error) {
    return (
      <div className="cf-table-wrapper">
        <ErrorState title="Failed to load table" message={error} onRetry={onRetry} />
      </div>
    );
  }

  return (
    <div className="cf-table-wrapper">
      <table className="cf-table">
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.key} style={col.width ? { width: col.width } : undefined}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <SkeletonTableRows columns={columns.length || 1} rows={4} />
          ) : data.length === 0 ? (
            <tr>
              <td colSpan={columns.length || 1}>
                <EmptyState title={emptyTitle} description={emptyDescription} />
              </td>
            </tr>
          ) : (
            data.map((row, idx) => (
              <tr
                key={row[keyField] ?? idx}
                className={onRowClick ? 'cf-table__row--clickable' : undefined}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
              >
                {columns.map((col) => (
                  <td key={col.key}>{col.render ? col.render(row) : row[col.key]}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
