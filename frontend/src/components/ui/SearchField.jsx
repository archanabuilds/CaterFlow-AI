import { Search, X } from 'lucide-react';
import './ui.css';

export default function SearchField({
  value,
  onChange,
  placeholder = 'Search...',
  label = 'Search',
  className = '',
  id = 'cf-search-input',
}) {
  return (
    <div className={`cf-search ${className}`.trim()}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <span className="cf-search__icon" aria-hidden="true">
        <Search size={16} />
      </span>
      <input
        id={id}
        type="search"
        className="cf-search__input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
      {value && (
        <button
          type="button"
          className="cf-search__clear"
          onClick={() => onChange('')}
          aria-label="Clear search"
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
