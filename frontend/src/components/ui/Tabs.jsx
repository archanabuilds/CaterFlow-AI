import './extras.css';

export default function Tabs({ tabs = [], activeTab, onChange }) {
  return (
    <div className="cf-tabs" role="tablist">
      {tabs.map((tab) => {
        const Icon = tab.icon || null;
        const isActive = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`cf-tab ${isActive ? 'cf-tab--active' : ''}`.trim()}
            onClick={() => onChange(tab.id)}
          >
            {Icon && <Icon size={15} aria-hidden="true" />}
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span style={{ fontSize: 'var(--text-xs)', opacity: 0.75 }}>({tab.count})</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
