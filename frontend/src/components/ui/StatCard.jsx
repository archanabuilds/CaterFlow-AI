import './extras.css';

export default function StatCard({
  label,
  value,
  meta = '',
  icon: Icon = null,
  tone = 'default',
  onClick = null,
}) {
  const Tag = onClick ? 'button' : 'div';
  const iconToneClass =
    tone === 'warning'
      ? 'cf-stat-card__icon--warning'
      : tone === 'danger'
      ? 'cf-stat-card__icon--danger'
      : '';

  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick || undefined}
      className={`cf-stat-card ${onClick ? 'cf-stat-card--clickable' : ''}`.trim()}
    >
      <div className="cf-stat-card__top">
        <span className="cf-stat-card__label">{label}</span>
        {Icon && (
          <span className={`cf-stat-card__icon ${iconToneClass}`.trim()} aria-hidden="true">
            <Icon size={17} />
          </span>
        )}
      </div>
      <div className="cf-stat-card__value">{value}</div>
      {meta && <div className="cf-stat-card__meta">{meta}</div>}
    </Tag>
  );
}
