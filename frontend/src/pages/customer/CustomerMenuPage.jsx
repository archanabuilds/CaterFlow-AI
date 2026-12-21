import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, UtensilsCrossed } from 'lucide-react';
import { publicApi } from '../../services/api';
import { formatCurrency } from '../../utils/formatters';
import { Badge, Button, EmptyState, ErrorState, FoodImage, SearchField } from '../../components/ui';
import { DietaryIndicator } from '../../components/customer/DietaryIndicator';

export function CustomerMenuPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialCategory = searchParams.get('category') || 'All';

  const [catalogue, setCatalogue] = useState({ categories: [], grouped: [], items: [] });
  const [selectedCategory, setSelectedCategory] = useState(initialCategory);
  const [dietary, setDietary] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadCatalogue = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await publicApi.getCatalogue();
      setCatalogue({
        categories: res.categories || [],
        grouped: res.grouped || [],
        items: res.items || [],
      });
    } catch (err) {
      setError(err?.message || 'Unable to load food catalogue.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCatalogue();
  }, [loadCatalogue]);

  const filteredGrouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (catalogue.grouped || [])
      .filter((group) => selectedCategory === 'All' || group.category === selectedCategory)
      .map((group) => ({
        category: group.category,
        items: (group.items || []).filter((item) => {
          if (dietary === 'veg' && !item.isVegetarian) return false;
          if (dietary === 'non_veg' && item.isVegetarian) return false;
          if (q) {
            const hay = `${item.name} ${item.description} ${item.category} ${(item.allergens || []).join(' ')}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [catalogue.grouped, selectedCategory, dietary, search]);

  function handleCategoryClick(catName) {
    setSelectedCategory(catName);
    const next = new URLSearchParams(searchParams);
    if (catName === 'All') {
      next.delete('category');
    } else {
      next.set('category', catName);
    }
    setSearchParams(next, { replace: true });
  }

  return (
    <section className="cp-section">
      <div className="cp-container">
        <div className="cp-section__head">
          <div>
            <div className="cp-eyebrow">Culinary Selection</div>
            <h1 className="cp-h1">Food Catalogue</h1>
            <p className="cp-lead">
              Browse dishes organized by course with clear Veg/Non-Veg indicators, allergen notes,
              and package customization add-on pricing.
            </p>
          </div>
          <Link to="/customer/order">
            <Button variant="primary" rightIcon={<ArrowRight size={15} />}>
              Build Custom Menu
            </Button>
          </Link>
        </div>

        <div className="cp-filter-bar">
          <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
            {[
              { id: 'all', label: 'All Dishes' },
              { id: 'veg', label: 'Pure Veg Only' },
              { id: 'non_veg', label: 'Non-Veg Only' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`cp-pill-btn ${dietary === opt.id ? 'cp-pill-btn--active' : ''}`}
                onClick={() => setDietary(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div style={{ minWidth: 240, flex: '0 1 320px' }}>
            <SearchField
              id="cust-menu-search"
              label="Search dishes"
              value={search}
              onChange={setSearch}
              placeholder="Search dishes, ingredients, allergens..."
            />
          </div>
        </div>

        {/* Course category chips */}
        {catalogue.categories.length > 0 && (
          <div
            className="cf-row-wrap"
            style={{ gap: 'var(--space-2)', marginBottom: 'var(--space-6)' }}
          >
            <button
              type="button"
              className={`cp-pill-btn ${selectedCategory === 'All' ? 'cp-pill-btn--active' : ''}`}
              onClick={() => handleCategoryClick('All')}
            >
              All Courses
            </button>
            {catalogue.categories.map((cat) => (
              <button
                key={cat}
                type="button"
                className={`cp-pill-btn ${selectedCategory === cat ? 'cp-pill-btn--active' : ''}`}
                onClick={() => handleCategoryClick(cat)}
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        {error ? (
          <ErrorState message={error} onRetry={loadCatalogue} />
        ) : loading ? (
          <div className="cp-grid-3">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="cp-skeleton" />
            ))}
          </div>
        ) : filteredGrouped.length === 0 ? (
          <EmptyState
            icon={UtensilsCrossed}
            title="No dishes match your selection"
            description="Try selecting All Courses or clearing your dietary/search filters."
          />
        ) : (
          <div className="cf-stack" style={{ gap: 'var(--space-8)' }}>
            {filteredGrouped.map((group) => (
              <div key={group.category}>
                <div
                  className="cf-row-wrap"
                  style={{
                    justifyContent: 'space-between',
                    marginBottom: 'var(--space-4)',
                    paddingBottom: 'var(--space-2)',
                    borderBottom: '1px solid var(--color-border)',
                  }}
                >
                  <h2 className="cp-h2">{group.category}</h2>
                  <Badge variant="neutral">{group.items.length} dishes</Badge>
                </div>

                <div className="cp-grid-3">
                  {group.items.map((item) => (
                    <article key={item.id} className="cp-card">
                      <div className="cp-card__media">
                        <FoodImage
                          src={item.imageUrl}
                          alt={item.name}
                          kind="dish"
                        />
                        <div className="cp-card__diet-overlay">
                          <DietaryIndicator isVegetarian={item.isVegetarian} />
                        </div>
                      </div>
                      <div className="cp-card__body">
                        <div className="cf-row-wrap" style={{ justifyContent: 'space-between', gap: 6 }}>
                          <Badge variant="neutral">{item.category}</Badge>
                          <Badge variant={item.priceAdjustmentPerPlate > 0 ? 'warning' : 'success'}>
                            {item.priceAdjustmentPerPlate > 0
                              ? `+${formatCurrency(item.priceAdjustmentPerPlate)} / plate`
                              : 'Package Standard'}
                          </Badge>
                        </div>

                        <h3 className="cp-card__title">{item.name}</h3>
                        <p className="cp-card__desc">{item.description}</p>

                        {item.allergens?.length > 0 && (
                          <div className="cp-chip-list">
                            {item.allergens.map((alg) => (
                              <span key={alg} className="cp-chip">
                                Allergen: {alg}
                              </span>
                            ))}
                          </div>
                        )}

                        {item.eligiblePackageCategories?.length > 0 && (
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginTop: 'auto' }}>
                            Eligible: {item.eligiblePackageCategories.join(', ')}
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
