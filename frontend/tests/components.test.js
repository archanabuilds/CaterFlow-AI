import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const frontendRoot = path.resolve(import.meta.dirname, '..');
const cacheDir = path.join(frontendRoot, '.test-build');

async function loadFrontendModule(relativePath) {
  await fs.mkdir(cacheDir, { recursive: true });
  const entry = path.join(frontendRoot, relativePath);
  const outFile = path.join(
    cacheDir,
    `${relativePath.replace(/[\\/.]/g, '_')}.mjs`
  );
  await build({
    entryPoints: [entry],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    external: ['react', 'react-dom', 'react-router-dom', 'lucide-react', 'recharts', 'axios'],
    loader: { '.css': 'empty' },
    logLevel: 'silent',
  });
  return import(`${pathToFileURL(outFile).href}?t=${Date.now()}`);
}

test.after(async () => {
  await fs.rm(cacheDir, { recursive: true, force: true });
});

test('Frontend UI components render loading skeletons, empty states, error retry states, stat cards, tabs, tables, and modals safely', async () => {
  const ui = await loadFrontendModule('src/components/ui/index.js');
  const { default: PageHeader } = await loadFrontendModule('src/components/layout/PageHeader.jsx');

  const statHtml = renderToStaticMarkup(
    createElement(ui.StatCard, {
      label: 'Recorded Revenue',
      value: '₹75,000',
      meta: 'Quoted pipeline: ₹1,50,000',
      tone: 'warning',
    })
  );
  assert.match(statHtml, /Recorded Revenue/);
  assert.match(statHtml, /₹75,000/);
  assert.match(statHtml, /Quoted pipeline/);

  const errorHtml = renderToStaticMarkup(
    createElement(ui.ErrorState, {
      title: 'Dashboard failed',
      message: 'Backend offline',
      onRetry: () => {},
    })
  );
  assert.match(errorHtml, /role="alert"/);
  assert.match(errorHtml, /Dashboard failed/);
  assert.match(errorHtml, /Try again/);

  const emptyHtml = renderToStaticMarkup(
    createElement(ui.EmptyState, {
      title: 'No orders found',
      description: 'Try clearing date filters.',
    })
  );
  assert.match(emptyHtml, /No orders found/);
  assert.match(emptyHtml, /Try clearing date filters/);

  const tabsHtml = renderToStaticMarkup(
    createElement(ui.Tabs, {
      activeTab: 'monthly',
      onChange: () => {},
      tabs: [
        { id: 'monthly', label: 'Monthly Summary', count: 6 },
        { id: 'wastage', label: 'Wastage', count: 2 },
      ],
    })
  );
  assert.match(tabsHtml, /aria-selected="true"/);
  assert.match(tabsHtml, /Monthly Summary/);
  assert.match(tabsHtml, /Wastage/);

  const emptyTableHtml = renderToStaticMarkup(
    createElement(ui.Table, {
      columns: [{ key: 'name', header: 'Ingredient' }],
      data: [],
      emptyTitle: 'Inventory empty',
    })
  );
  assert.match(emptyTableHtml, /Inventory empty/);

  const loadingTableHtml = renderToStaticMarkup(
    createElement(ui.Table, {
      columns: [{ key: 'name', header: 'Ingredient' }],
      data: [],
      loading: true,
    })
  );
  assert.match(loadingTableHtml, /cf-skeleton/);

  const closedModal = renderToStaticMarkup(
    createElement(ui.Modal, { isOpen: false, onClose: () => {}, title: 'Hidden' }, 'Body')
  );
  assert.equal(closedModal, '');

  const openModal = renderToStaticMarkup(
    createElement(ui.Modal, { isOpen: true, onClose: () => {}, title: 'Printable Report' }, 'Ready')
  );
  assert.match(openModal, /role="dialog"/);
  assert.match(openModal, /Printable Report/);

  const headerHtml = renderToStaticMarkup(
    createElement(PageHeader, {
      title: 'Dashboard',
      subtitle: 'Real-time catering metrics',
    })
  );
  assert.match(headerHtml, /Dashboard/);
  assert.match(headerHtml, /Real-time catering metrics/);

  const mdHtml = renderToStaticMarkup(
    createElement(ui.MarkdownContent, {
      content:
        '### Upcoming Orders\n\n- Total orders: **4**\n\n| Order | Status |\n|---|---|\n| ORD-101 | Confirmed |',
    })
  );
  assert.match(mdHtml, /Upcoming Orders/);
  assert.match(mdHtml, /<strong>4<\/strong>/);
  assert.match(mdHtml, /<table class="cf-table">/);
  assert.match(mdHtml, /ORD-101/);
});

test('Frontend RBAC permissions & formatters enforce role boundaries and currency formatting', async () => {
  const { PERMISSIONS, canAccessRoute } = await loadFrontendModule('src/config/permissions.js');
  const { formatCurrency, getStatusBadgeVariant, formatLabel } = await loadFrontendModule(
    'src/utils/formatters.js'
  );

  // Role route isolation
  assert.equal(canAccessRoute('owner', '/'), true);
  assert.equal(canAccessRoute('owner', '/settings'), true);
  assert.equal(canAccessRoute('owner', '/ai-agent'), true);
  assert.equal(canAccessRoute('manager', '/settings'), false);
  assert.equal(canAccessRoute('manager', '/ai-agent'), true);
  assert.equal(canAccessRoute('kitchen_staff', '/orders'), false);
  assert.equal(canAccessRoute('kitchen_staff', '/staff-tasks'), true);
  assert.equal(canAccessRoute('inventory_staff', '/reports'), false);
  assert.equal(canAccessRoute('inventory_staff', '/inventory'), true);

  // Owner-only approvals
  assert.equal(PERMISSIONS.canApprovePurchases('owner'), true);
  assert.equal(PERMISSIONS.canApprovePurchases('manager'), false);
  assert.equal(PERMISSIONS.canApproveAgentActions('owner'), true);
  assert.equal(PERMISSIONS.canApproveAgentActions('manager'), false);

  // Formatters
  assert.match(formatCurrency(50000), /50,000/);
  assert.equal(getStatusBadgeVariant('Confirmed'), 'success');
  assert.equal(getStatusBadgeVariant('Cancelled'), 'danger');
  assert.equal(getStatusBadgeVariant('Quotation'), 'warning');
  assert.equal(formatLabel('kitchen_staff'), 'Kitchen Staff');
});

test('Phase 12 Customer DietaryIndicator renders Pure Veg, Non-Veg, and Mixed classifications', async () => {
  const { DietaryIndicator } = await loadFrontendModule(
    'src/components/customer/DietaryIndicator.jsx'
  );

  const vegHtml = renderToStaticMarkup(createElement(DietaryIndicator, { isVegetarian: true }));
  assert.match(vegHtml, /Pure Veg/);
  assert.match(vegHtml, /cp-diet--veg/);

  const nonVegHtml = renderToStaticMarkup(
    createElement(DietaryIndicator, { dietaryType: 'non_veg' })
  );
  assert.match(nonVegHtml, /Non-Veg/);
  assert.match(nonVegHtml, /cp-diet--nonveg/);

  const mixedHtml = renderToStaticMarkup(
    createElement(DietaryIndicator, { dietaryType: 'mixed' })
  );
  assert.match(mixedHtml, /Veg &amp; Non-Veg/);
});

test('FoodImage & ImageUrlField render real photo URLs, strip legacy SVGs, and show accessible fallback', async () => {
  const ui = await loadFrontendModule('src/components/ui/index.js');
  const { cleanImageUrl, suggestPhotoForContext } = await loadFrontendModule('src/utils/foodImages.js');

  assert.equal(cleanImageUrl('/images/food/curry.svg'), '');
  const onionUrl = suggestPhotoForContext({ kind: 'ingredient', name: 'Red Onions' });
  assert.ok(onionUrl.startsWith('https://'));
  assert.match(onionUrl, /Red_onions/);

  const dishHtml = renderToStaticMarkup(
    createElement(ui.FoodImage, {
      src: onionUrl,
      alt: 'Red Onions',
      kind: 'ingredient',
    })
  );
  assert.match(dishHtml, /<img/);
  assert.match(dishHtml, /alt="Red Onions"/);
  assert.match(dishHtml, /loading="lazy"/);

  const fallbackHtml = renderToStaticMarkup(
    createElement(ui.FoodImage, {
      src: '/images/food/veg-feast.svg',
      alt: 'Custom Dish',
      kind: 'dish',
    })
  );
  assert.match(fallbackHtml, /No photo added/);
  assert.equal(/<img/.test(fallbackHtml), false);

  const mgrHtml = renderToStaticMarkup(
    createElement(ui.ImageUrlField, {
      id: 'test-img-field',
      label: 'Dish Photo',
      kind: 'dish',
      itemName: 'Paneer Butter Masala',
      value: '',
      onChange: () => {},
    })
  );
  assert.match(mgrHtml, /Auto-Match Photo/);
  assert.match(mgrHtml, /Verified Photos/);
});
