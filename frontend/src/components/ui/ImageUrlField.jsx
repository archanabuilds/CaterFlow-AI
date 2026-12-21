import { useState } from 'react';
import { Image as ImageIcon, Sparkles, Trash2 } from 'lucide-react';
import {
  cleanImageUrl,
  getGalleryForKind,
  suggestPhotoForContext,
} from '../../utils/foodImages';
import Button from './Button';
import FoodImage from './FoodImage';
import { FormField, Input } from './FormControls';

/**
 * Reusable admin photograph manager:
 * - Add / edit external photo URL
 * - Live cropped photograph preview + broken-image check
 * - Auto-match verified photo from dish/recipe/package/ingredient name
 * - Verified photograph picker (separates raw ingredients from cooked dishes)
 * - Remove image cleanly (falls back cleanly everywhere)
 */
export default function ImageUrlField({
  id,
  label = 'Photograph URL',
  value = '',
  onChange,
  kind = 'dish',
  itemName = '',
  itemCategory = '',
  isVegetarian = true,
  dietaryType = 'veg',
  hint = 'Paste a verified https:// food photograph URL or pick from the verified library.',
}) {
  const [galleryOpen, setGalleryOpen] = useState(false);
  const currentUrl = cleanImageUrl(value);
  const gallery = getGalleryForKind(kind);

  const handleAutoMatch = () => {
    const suggested = suggestPhotoForContext({
      kind,
      name: itemName,
      category: itemCategory,
      isVegetarian,
      dietaryType,
    });
    if (suggested) {
      onChange(suggested);
    } else {
      setGalleryOpen(true);
    }
  };

  return (
    <div className="cf-img-field">
      <div className="cf-img-field__row">
        <div className="cf-img-field__preview">
          <FoodImage
            src={currentUrl}
            alt={itemName || label}
            kind={kind}
            aspectRatio="4 / 3"
            lazy={false}
          />
        </div>

        <div className="cf-img-field__controls">
          <FormField id={id} label={label} hint={hint}>
            <Input
              id={id}
              value={value || ''}
              onChange={(e) => onChange(e.target.value)}
              placeholder="https://thumb.wikimedia.org/.../960px-..."
            />
          </FormField>

          <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<Sparkles size={13} />}
              onClick={handleAutoMatch}
            >
              Auto-Match Photo
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<ImageIcon size={13} />}
              onClick={() => setGalleryOpen((prev) => !prev)}
            >
              {galleryOpen ? 'Hide Library' : 'Verified Photos'}
            </Button>
            {currentUrl && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                leftIcon={<Trash2 size={13} />}
                onClick={() => onChange('')}
              >
                Remove Image
              </Button>
            )}
          </div>
        </div>
      </div>

      {galleryOpen && (
        <div className="cf-img-field__gallery" role="region" aria-label="Verified photograph choices">
          <div className="cf-img-field__gallery-head">
            <span>
              Select verified {kind === 'ingredient' ? 'raw ingredient' : kind} photograph
            </span>
          </div>
          <div className="cf-img-field__grid">
            {gallery.map((entry) => {
              const isSelected = currentUrl === entry.url;
              return (
                <button
                  key={entry.url}
                  type="button"
                  className={`cf-img-field__tile ${isSelected ? 'cf-img-field__tile--active' : ''}`}
                  onClick={() => {
                    onChange(entry.url);
                    setGalleryOpen(false);
                  }}
                >
                  <FoodImage
                    src={entry.url}
                    alt={entry.label}
                    kind={kind}
                    aspectRatio="16 / 10"
                  />
                  <span className="cf-img-field__tile-label">{entry.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
