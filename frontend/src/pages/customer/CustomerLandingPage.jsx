import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarCheck2, ChefHat, PhoneCall, Sparkles, UtensilsCrossed } from 'lucide-react';
import { publicApi } from '../../services/api';
import { formatCurrency } from '../../utils/formatters';
import { Badge, Button, EmptyState, ErrorState, FoodImage } from '../../components/ui';
import { DietaryIndicator } from '../../components/customer/DietaryIndicator';
import { HERO_FOOD_TILES } from '../../utils/foodImages';

export function CustomerLandingPage() {
  const [packagesData, setPackagesData] = useState([]);
  const [categoriesData, setCategoriesData] = useState([]);
  const [business, setBusiness] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadLandingData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [pkgRes, catRes, bizRes] = await Promise.all([
        publicApi.listPackages(),
        publicApi.listCategories(),
        publicApi.getBusiness(),
      ]);
      setPackagesData(pkgRes.packages || []);
      setCategoriesData(catRes.categories || []);
      setBusiness(bizRes.business || null);
    } catch (err) {
      setError(err?.message || 'Unable to load catering catalogue right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLandingData();
  }, [loadLandingData]);

  const vegPackages = useMemo(
    () => packagesData.filter((p) => p.dietaryType === 'veg'),
    [packagesData]
  );
  const nonVegAndCustomPackages = useMemo(
    () => packagesData.filter((p) => p.dietaryType !== 'veg'),
    [packagesData]
  );

  return (
    <div>
      {/* Hero Banner */}
      <section className="cp-hero">
        <div className="cp-container cp-hero__grid">
          <div>
            <div className="cp-eyebrow">
              <Sparkles size={14} /> Crafted Fresh For Every Celebration
            </div>
            <h1 className="cp-h1">
              {business?.name || 'Memorable Event Catering'}, Tailored Per Plate
            </h1>
            <p className="cp-lead">
              Explore curated Pure Veg and Non-Veg catering packages, browse our live seasonal
              food catalogue, and customize dishes for weddings, corporate offsites, and family
              milestones.
            </p>
            <div className="cp-hero__cta">
              <Link to="/customer/packages">
                <Button variant="primary" size="lg" rightIcon={<ArrowRight size={16} />}>
                  Explore Packages
                </Button>
              </Link>
              <Link to="/customer/menu">
                <Button
                  variant="outline"
                  size="lg"
                  style={{
                    backgroundColor: 'rgba(255,255,255,0.1)',
                    color: '#ffffff',
                    borderColor: 'rgba(255,255,255,0.3)',
                  }}
                >
                  Browse Food Catalogue
                </Button>
              </Link>
              <Link to="/customer/order">
                <Button
                  variant="ghost"
                  size="lg"
                  style={{ color: '#a7f3d0' }}
                  leftIcon={<CalendarCheck2 size={16} />}
                >
                  Customize Menu
                </Button>
              </Link>
            </div>
          </div>

          <div className="cp-hero__visual" aria-hidden="true">
            {HERO_FOOD_TILES.map((tile) => (
              <div key={tile.url} className="cp-hero__tile">
                <FoodImage src={tile.url} alt={tile.alt} kind="package" lazy={false} />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Catering Packages Showcase */}
      <section className="cp-section">
        <div className="cp-container">
          <div className="cp-section__head">
            <div>
              <div className="cp-eyebrow">Curated Catering Plans</div>
              <h2 className="cp-h2">Veg &amp; Non-Veg Packages</h2>
              <p className="cp-lead">
                Transparent per-plate pricing with flexible menu swaps and minimum guest guidance.
              </p>
            </div>
            <Link to="/customer/packages">
              <Button variant="outline" rightIcon={<ArrowRight size={15} />}>
                View All Packages
              </Button>
            </Link>
          </div>

          {error ? (
            <ErrorState message={error} onRetry={loadLandingData} />
          ) : loading ? (
            <div className="cp-grid-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="cp-skeleton" />
              ))}
            </div>
          ) : packagesData.length === 0 ? (
            <EmptyState
              icon={UtensilsCrossed}
              title="No active packages published yet"
              description="Check back soon or browse individual dishes from the food catalogue."
            />
          ) : (
            <div className="cf-stack" style={{ gap: 'var(--space-8)' }}>
              {vegPackages.length > 0 && (
                <div>
                  <div className="cf-row-wrap" style={{ marginBottom: 'var(--space-4)', gap: 10 }}>
                    <DietaryIndicator dietaryType="veg" size="md" />
                    <span style={{ fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                      Pure Vegetarian Menus ({vegPackages.length})
                    </span>
                  </div>
                  <div className="cp-grid-3">
                    {vegPackages.map((pkg) => (
                      <PackagePreviewCard key={pkg.id} pkg={pkg} />
                    ))}
                  </div>
                </div>
              )}

              {nonVegAndCustomPackages.length > 0 && (
                <div>
                  <div className="cf-row-wrap" style={{ marginBottom: 'var(--space-4)', gap: 10 }}>
                    <DietaryIndicator dietaryType="non_veg" size="md" />
                    <span style={{ fontWeight: 600, color: 'var(--color-text-secondary)' }}>
                      Non-Veg &amp; Custom Feast Menus ({nonVegAndCustomPackages.length})
                    </span>
                  </div>
                  <div className="cp-grid-3">
                    {nonVegAndCustomPackages.map((pkg) => (
                      <PackagePreviewCard key={pkg.id} pkg={pkg} />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Food Categories Overview */}
      <section className="cp-section cp-section--surface">
        <div className="cp-container">
          <div className="cp-section__head">
            <div>
              <div className="cp-eyebrow">Dish Courses</div>
              <h2 className="cp-h2">Explore the Food Catalogue</h2>
              <p className="cp-lead">
                From welcome coolers to slow-cooked biryanis, artisan breads, and plated desserts.
              </p>
            </div>
            <Link to="/customer/menu">
              <Button variant="primary" rightIcon={<ArrowRight size={15} />}>
                Open Full Menu
              </Button>
            </Link>
          </div>

          {categoriesData.length === 0 && !loading ? (
            <EmptyState
              icon={ChefHat}
              title="Menu categories are being updated"
              description="Our culinary team is finalizing the seasonal food list."
            />
          ) : (
            <div className="cp-grid-4">
              {categoriesData
                .filter((cat) => cat.itemCount > 0)
                .map((cat) => (
                  <Link
                    key={cat.name}
                    to={`/customer/menu?category=${encodeURIComponent(cat.name)}`}
                    className="cp-card"
                    style={{ textDecoration: 'none' }}
                  >
                    <div className="cp-card__media" style={{ aspectRatio: '16 / 9' }}>
                      <FoodImage
                        src={cat.coverImageUrl}
                        alt={`${cat.name} dishes`}
                        kind="dish"
                      />
                    </div>
                    <div style={{ padding: 'var(--space-4) var(--space-5)' }}>
                      <div style={{ fontWeight: 700, fontSize: 'var(--text-md)', color: 'var(--color-text-primary)' }}>
                        {cat.name}
                      </div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginTop: 4 }}>
                        {cat.itemCount} {cat.itemCount === 1 ? 'dish' : 'dishes'} available
                      </div>
                      <div
                        style={{
                          marginTop: 'var(--space-3)',
                          fontSize: 'var(--text-xs)',
                          fontWeight: 600,
                          color: 'var(--color-primary)',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        Explore course <ArrowRight size={13} />
                      </div>
                    </div>
                  </Link>
                ))}
            </div>
          )}
        </div>
      </section>

      {/* Customization & Contact CTA */}
      <section className="cp-section">
        <div className="cp-container">
          <div
            style={{
              background: 'linear-gradient(135deg, #ecfdf5 0%, #ffffff 100%)',
              border: '1px solid var(--color-primary-border)',
              borderRadius: 'var(--radius-xl)',
              padding: 'var(--space-8)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-6)',
            }}
          >
            <div style={{ maxWidth: '60ch' }}>
              <div className="cp-eyebrow">Bespoke Event Planning</div>
              <h2 className="cp-h2">Want to Build a Custom Menu for Your Event?</h2>
              <p className="cp-lead" style={{ marginTop: 'var(--space-2)' }}>
                Pick a base package, adjust guest headcount, add regional specialties, and see live
                per-plate pricing before speaking with our event coordinator.
              </p>
            </div>
            <div className="cf-row-wrap" style={{ gap: 'var(--space-3)' }}>
              <Link to="/customer/order">
                <Button variant="primary" size="lg">
                  Start Menu Configurator
                </Button>
              </Link>
              {business?.phone && (
                <a href={`tel:${business.phone}`}>
                  <Button variant="outline" size="lg" leftIcon={<PhoneCall size={15} />}>
                    Call {business.phone}
                  </Button>
                </a>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function PackagePreviewCard({ pkg }) {
  return (
    <article className="cp-card">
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
          <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
            Min {pkg.minimumGuestCount} guests
          </span>
        </div>
        <h3 className="cp-card__title">{pkg.name}</h3>
        <p className="cp-card__desc">{pkg.description}</p>
        {pkg.defaultItems?.length > 0 && (
          <div className="cp-chip-list">
            {pkg.defaultItems.slice(0, 3).map((item) => (
              <span key={item.menuItemId} className="cp-chip">
                {item.name}
              </span>
            ))}
            {pkg.defaultItemsCount > 3 && (
              <span className="cp-chip">+{pkg.defaultItemsCount - 3} more</span>
            )}
          </div>
        )}
        <div className="cp-card__meta">
          <div>
            <div className="cp-price">
              {formatCurrency(pkg.basePricePerPlate)}
              <span className="cp-price__unit"> / plate</span>
            </div>
          </div>
          <Link to={`/customer/order?packageId=${encodeURIComponent(pkg.id)}`}>
            <Button variant="primary" size="sm">
              Customize
            </Button>
          </Link>
        </div>
      </div>
    </article>
  );
}
