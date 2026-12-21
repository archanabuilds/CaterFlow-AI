import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChefHat, UtensilsCrossed, Wheat } from 'lucide-react';
import { cleanImageUrl } from '../../utils/foodImages';

const KIND_ICONS = {
  package: ChefHat,
  recipe: BookOpen,
  ingredient: Wheat,
  dish: UtensilsCrossed,
};

/**
 * Reusable photograph component with shimmer placeholder, accessible alt text,
 * lazy loading, consistent aspect ratio cropping, and clean broken-image fallback.
 */
export default function FoodImage({
  src,
  alt = '',
  kind = 'dish',
  aspectRatio,
  compact = false,
  lazy = true,
  className = '',
  style = {},
}) {
  const normalizedSrc = cleanImageUrl(src);
  const imgRef = useRef(null);
  const [loaded, setLoaded] = useState(false);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setLoaded(true);
    } else {
      setLoaded(false);
    }
  }, [normalizedSrc]);

  const FallbackIcon = KIND_ICONS[kind] || UtensilsCrossed;
  const showFallback = !normalizedSrc || errored;

  const containerStyle = {
    ...(aspectRatio ? { aspectRatio } : {}),
    ...style,
  };

  return (
    <div
      className={`cf-food-img ${compact ? 'cf-food-img--compact' : ''} ${className}`.trim()}
      style={containerStyle}
    >
      {!showFallback && !loaded && <div className="cf-food-img__shimmer" aria-hidden="true" />}

      {showFallback ? (
        <div
          className="cf-food-img__fallback"
          role="img"
          aria-label={alt || `${kind} photograph unavailable`}
        >
          <FallbackIcon size={compact ? 16 : 26} strokeWidth={1.75} aria-hidden="true" />
          {!compact && <span>No photo added</span>}
        </div>
      ) : (
        <img
          ref={imgRef}
          src={normalizedSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          loading={lazy && !compact ? 'lazy' : 'eager'}
          decoding="async"
          className={`cf-food-img__el ${loaded ? 'cf-food-img__el--loaded' : ''}`}
          onLoad={() => setLoaded(true)}
          onError={() => setErrored(true)}
        />
      )}
    </div>
  );
}
