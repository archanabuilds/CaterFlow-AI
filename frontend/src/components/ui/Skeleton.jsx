import './ui.css';

export function Skeleton({ width = '100%', height = '16px', circle = false, className = '' }) {
  return (
    <span
      className={`cf-skeleton ${circle ? 'cf-skeleton--circle' : ''} ${className}`.trim()}
      style={{ width, height }}
      aria-hidden="true"
    />
  );
}

export function SkeletonTableRows({ columns = 4, rows = 4 }) {
  return Array.from({ length: rows }).map((_, rowIdx) => (
    <tr key={rowIdx}>
      {Array.from({ length: columns }).map((__, colIdx) => (
        <td key={colIdx}>
          <Skeleton width={colIdx === 0 ? '70%' : '85%'} height="14px" />
        </td>
      ))}
    </tr>
  ));
}
