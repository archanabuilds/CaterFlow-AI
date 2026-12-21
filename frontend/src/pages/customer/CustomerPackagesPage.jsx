import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Users, UtensilsCrossed } from 'lucide-react';
import { publicApi } from '../../services/api';
import { formatCurrency } from '../../utils/formatters';
import { Badge, Button, EmptyState, ErrorState, FoodImage, Modal, SearchField } from '../../components/ui';
import { DietaryIndicator } from '../../components/customer/DietaryIndicator';

const DIETARY_TABS = [
  { id: 'all', label: 'All Packages' },
  { id: 'veg', label: 'Pure Veg' },
  { id: 'non_veg', label: 'Non-Veg' },
  { id: 'mixed', label: 'Custom / Mixed' },
];

export function CustomerPackagesPage() {
  const navigate = useNavigate();
  const [packagesList, setPackagesList] = useState([]);
  const [dietaryFilter, setDietaryFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedPkg, setSelectedPkg] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadPackages = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await publicApi.listPackages();
      setPackagesList(res.packages || []);
    } catch (err) {
      setError(err?.message || 'Unable to load catering packages.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPackages();
  }, [loadPackages]);

  const filteredPackages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return packagesList.filter((pkg) => {
      if (dietaryFilter !== 'all' && pkg.dietaryType !== dietaryFilter) return false;
      if (q) {
        const hay = `${pkg.name} ${pkg.description} ${pkg.foodCategory}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [packagesList, dietaryFilter, search]);

  async function openDetails(pkg) {
    setSelectedPkg(pkg);
    setDetailLoading(true);
    try {
      const res = await publicApi.getPackage(pkg.id);
      if (res.package) {
        setSelectedPkg(res.package);
      }
    } catch {
      // Keep summary package data if detail refresh fails
    } finally {
      setDetailLoading(false);
    }
  }

  return (
    <section className="cp-section">
      <div className="cp-container">
        <div className="cp-section__head">
          <div>
            <div className="cp-eyebrow">Event Dining Tiers</div>
            <h1 className="cp-h1">Catering Packages</h1>
            <p className="cp-lead">
              Compare Pure Veg, Non-Veg, and customizable catering plans with default course lists
              and minimum guest guidelines.
            </p>
          </div>
          <Button
            variant="primary"
            rightIcon={<ArrowRight size={15} />}
            onClick={() => navigate('/customer/order')}
          >
            Customize &amp; Estimate
          </Button>
        </div>

        <div className="cp-filter-bar">
          <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
            {DIETARY_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`cp-pill-btn ${dietaryFilter === tab.id ? 'cp-pill-btn--active' : ''}`}
                onClick={() => setDietaryFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div style={{ minWidth: 240, flex: '0 1 320px' }}>
            <SearchField
              id="pkg-search"
              label="Search packages"
              value={search}
              onChange={setSearch}
              placeholder="Search packages..."
            />
          </div>
        </div>

        {error ? (
          <ErrorState message={error} onRetry={loadPackages} />
        ) : loading ? (
          <div className="cp-grid-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="cp-skeleton" />
            ))}
          </div>
        ) : filteredPackages.length === 0 ? (
          <EmptyState
            icon={UtensilsCrossed}
            title="No packages match your filter"
            description="Try switching dietary filter or clearing your search query."
          />
        ) : (
          <div className="cp-grid-3">
            {filteredPackages.map((pkg) => (
              <article key={pkg.id} className="cp-card">
                <div className="cp-card__media">
                  <FoodImage
                    src={pkg.imageUrl}
                    alt={pkg.name}
                    kind="package"
                  />
                  <div className="cp-card__diet-overlay">
                    <DietaryIndicator dietaryType={pkg.dietaryType} />
                  </div>
                </div>
                <div className="cp-card__body">
                  <div className="cf-row-wrap" style={{ justifyContent: 'space-between', gap: 8 }}>
                    <Badge variant="neutral">{pkg.foodCategory}</Badge>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 'var(--text-xs)',
                        color: 'var(--color-text-muted)',
                      }}
                    >
                      <Users size={13} /> Min {pkg.minimumGuestCount} guests
                    </span>
                  </div>

                  <h2 className="cp-card__title">{pkg.name}</h2>
                  <p className="cp-card__desc">{pkg.description}</p>

                  <div>
                    <div
                      style={{
                        fontSize: 'var(--text-xs)',
                        fontWeight: 600,
                        color: 'var(--color-text-muted)',
                        marginBottom: 6,
                      }}
                    >
                      Included Default Dishes ({pkg.defaultItemsCount || pkg.defaultItems?.length || 0})
                    </div>
                    <div className="cp-chip-list">
                      {(pkg.defaultItems || []).slice(0, 4).map((item) => (
                        <span key={item.menuItemId} className="cp-chip">
                          {item.name}
                        </span>
                      ))}
                      {(pkg.defaultItemsCount || 0) > 4 && (
                        <span className="cp-chip">+{pkg.defaultItemsCount - 4} more</span>
                      )}
                    </div>
                  </div>

                  <div className="cp-card__meta">
                    <div className="cp-price">
                      {formatCurrency(pkg.basePricePerPlate)}
                      <span className="cp-price__unit"> / plate</span>
                    </div>
                    <div className="cf-row-wrap" style={{ gap: 8 }}>
                      <Button variant="outline" size="sm" onClick={() => openDetails(pkg)}>
                        Details
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => navigate(`/customer/order?packageId=${encodeURIComponent(pkg.id)}`)}
                      >
                        Customize
                      </Button>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Package Detail Modal */}
      <Modal
        isOpen={Boolean(selectedPkg)}
        onClose={() => setSelectedPkg(null)}
        title={selectedPkg?.name || 'Package Details'}
        size="lg"
        footer={
          selectedPkg && (
            <>
              <Button variant="outline" onClick={() => setSelectedPkg(null)}>
                Close
              </Button>
              <Button
                variant="primary"
                rightIcon={<ArrowRight size={15} />}
                onClick={() => navigate(`/customer/order?packageId=${encodeURIComponent(selectedPkg.id)}`)}
              >
                Customize This Package
              </Button>
            </>
          )
        }
      >
        {selectedPkg && (
          <div className="cf-stack" style={{ gap: 'var(--space-5)' }}>
            <div className="cf-row-wrap" style={{ justifyContent: 'space-between', gap: 12 }}>
              <DietaryIndicator dietaryType={selectedPkg.dietaryType} size="md" />
              <div className="cf-row-wrap" style={{ gap: 8 }}>
                <Badge variant="neutral">Min {selectedPkg.minimumGuestCount} Guests</Badge>
                <Badge variant="success">
                  Base {formatCurrency(selectedPkg.basePricePerPlate)} / plate
                </Badge>
              </div>
            </div>

            <p style={{ margin: 0, color: 'var(--color-text-secondary)', lineHeight: 1.6 }}>
              {selectedPkg.description}
            </p>

            <div>
              <h3 style={{ margin: '0 0 10px', fontSize: 'var(--text-md)' }}>
                Included Default Dishes {detailLoading ? '(Refreshing...)' : ''}
              </h3>
              {(selectedPkg.defaultItems || []).length === 0 ? (
                <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: 'var(--text-sm)' }}>
                  Flexible package — build your custom selection from our Food Catalogue in the
                  order configurator.
                </p>
              ) : (
                <div className="cp-grid-2">
                  {selectedPkg.defaultItems.map((item) => (
                    <div
                      key={item.menuItemId}
                      style={{
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-md)',
                        padding: 'var(--space-2) var(--space-3)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 10,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        <FoodImage src={item.imageUrl} alt={item.name} kind="dish" compact />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{item.name}</div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                            {item.category}
                          </div>
                        </div>
                      </div>
                      <DietaryIndicator isVegetarian={item.isVegetarian} showLabel={false} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
