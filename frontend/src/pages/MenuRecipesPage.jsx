import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FolderTree,
  Package,
  Pencil,
  Plus,
  Power,
  RotateCcw,
  Trash2,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react';
import { PageHeader } from '../components/layout';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FoodImage,
  FormField,
  ImageUrlField,
  Input,
  Modal,
  SearchField,
  Select,
  Table,
  Tabs,
  Textarea,
} from '../components/ui';
import { PERMISSIONS } from '../config/permissions';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { menuApi, packagesApi, recipesApi } from '../services/api';
import { formatCurrency, formatLabel, getStatusBadgeVariant } from '../utils/formatters';

const DEFAULT_FOOD_CATEGORIES = [
  'Welcome Drinks',
  'Starters',
  'Main Course',
  'Rice & Biryani',
  'Breads',
  'Desserts',
  'Ice Creams',
  'Beverages',
];

const EMPTY_MENU_FORM = {
  name: '',
  category: 'Main Course',
  mealType: 'Lunch / Dinner',
  pricePerServing: '0',
  priceAdjustmentPerPlate: '0',
  servingRuleRatio: '1',
  isVegetarian: true,
  isAvailable: true,
  isCustomerVisible: true,
  imageUrl: '',
  eligiblePackageCategoriesText: 'Standard Veg, Premium Veg, Standard Non-Veg, Premium Non-Veg, Custom Package',
  allergensText: '',
  description: '',
};

const EMPTY_PACKAGE_FORM = {
  name: '',
  foodCategory: 'Standard Veg',
  dietaryType: 'veg',
  basePricePerPlate: '450',
  minimumGuestCount: '50',
  minSelectableItems: '',
  maxSelectableItems: '',
  imageUrl: '',
  description: '',
  isActive: true,
  isCustomerVisible: true,
  displayOrder: '0',
};

const EMPTY_INGREDIENT_ROW = { name: '', quantity: '', unit: 'kg', unitCostSnapshot: '' };

const EMPTY_RECIPE_FORM = {
  name: '',
  menuItemId: '',
  category: 'Main Course',
  mealType: 'Lunch / Dinner',
  baseYield: '100',
  servingUnit: 'plates',
  prepTimeMinutes: '60',
  imageUrl: '',
  allergensText: '',
  prepInstructions: '',
  approvalStatus: 'pending_approval',
  ingredients: [{ ...EMPTY_INGREDIENT_ROW }],
};

export default function MenuRecipesPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const canEdit = PERMISSIONS.canEditMenuRecipes(user?.role);
  const { addToast } = useToast();

  const [activeTab, setActiveTab] = useState(() => searchParams.get('tab') || 'menu');

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t && ['menu', 'recipes', 'packages'].includes(t)) {
      setActiveTab(t);
    }
  }, [searchParams]);
  const [menuItems, setMenuItems] = useState([]);
  const [recipes, setRecipes] = useState([]);
  const [packages, setPackages] = useState([]);
  const [foodCategories, setFoodCategories] = useState(DEFAULT_FOOD_CATEGORIES);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [approvalFilter, setApprovalFilter] = useState('all');

  // Menu Item Modal
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState(null);
  const [menuForm, setMenuForm] = useState(EMPTY_MENU_FORM);
  const [menuErrors, setMenuErrors] = useState({});
  const [savingMenu, setSavingMenu] = useState(false);

  // Categories Modal
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [categoriesDraftText, setCategoriesDraftText] = useState('');
  const [savingCategories, setSavingCategories] = useState(false);

  // Package Modal
  const [packageModalOpen, setPackageModalOpen] = useState(false);
  const [editingPackage, setEditingPackage] = useState(null);
  const [packageForm, setPackageForm] = useState(EMPTY_PACKAGE_FORM);
  const [packageItemConfigs, setPackageItemConfigs] = useState({});
  const [packageErrors, setPackageErrors] = useState({});
  const [savingPackage, setSavingPackage] = useState(false);

  // Recipe Modal & Drawer
  const [recipeModalOpen, setRecipeModalOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState(null);
  const [recipeForm, setRecipeForm] = useState(EMPTY_RECIPE_FORM);
  const [recipeErrors, setRecipeErrors] = useState({});
  const [savingRecipe, setSavingRecipe] = useState(false);
  const [selectedRecipeId, setSelectedRecipeId] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [menuRes, recipeRes, pkgRes, catRes] = await Promise.all([
        menuApi.list({ includeArchived: includeArchived ? 'true' : 'false' }),
        recipesApi.list(),
        packagesApi.list({ includeInactive: 'true' }).catch(() => ({ data: [] })),
        menuApi.getCategories().catch(() => ({ data: { categories: DEFAULT_FOOD_CATEGORIES } })),
      ]);
      setMenuItems(menuRes.data || []);
      setRecipes(recipeRes.data || []);
      setPackages(pkgRes.data || []);
      if (catRes?.data?.categories?.length) {
        setFoodCategories(catRes.data.categories);
      }
    } catch (err) {
      setLoadError(err.message || 'Failed to load menu and recipes.');
    } finally {
      setLoading(false);
    }
  }, [includeArchived]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedRecipe = useMemo(
    () => recipes.find((r) => r.id === selectedRecipeId) || null,
    [recipes, selectedRecipeId]
  );

  const categories = useMemo(
    () =>
      Array.from(
        new Set([...foodCategories, ...menuItems.map((m) => m.category).filter(Boolean)])
      ),
    [foodCategories, menuItems]
  );

  const filteredPackages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (!q) return true;
      return (
        pkg.name.toLowerCase().includes(q) ||
        pkg.foodCategory.toLowerCase().includes(q) ||
        (pkg.description || '').toLowerCase().includes(q)
      );
    });
  }, [packages, search]);

  const filteredMenu = useMemo(() => {
    const q = search.trim().toLowerCase();
    return menuItems.filter((item) => {
      const matchesSearch =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.description || '').toLowerCase().includes(q);
      const matchesCat = categoryFilter === 'all' || item.category === categoryFilter;
      return matchesSearch && matchesCat;
    });
  }, [menuItems, search, categoryFilter]);

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return recipes.filter((r) => {
      const matchesSearch =
        !q ||
        r.name.toLowerCase().includes(q) ||
        r.ingredients.some((i) => i.name.toLowerCase().includes(q));
      const matchesApproval =
        approvalFilter === 'all' || r.approvalStatus === approvalFilter;
      return matchesSearch && matchesApproval;
    });
  }, [recipes, search, approvalFilter]);

  // Menu handlers
  const openAddMenu = () => {
    setEditingMenu(null);
    setMenuForm(EMPTY_MENU_FORM);
    setMenuErrors({});
    setMenuModalOpen(true);
  };

  const openEditMenu = (item) => {
    setEditingMenu(item);
    setMenuForm({
      name: item.name,
      category: item.category,
      mealType: item.mealType || 'Lunch / Dinner',
      pricePerServing: String(item.pricePerServing ?? 0),
      priceAdjustmentPerPlate: String(item.priceAdjustmentPerPlate ?? 0),
      servingRuleRatio: String(item.servingRuleRatio ?? 1),
      isVegetarian: Boolean(item.isVegetarian),
      isAvailable: item.isAvailable !== false,
      isCustomerVisible: item.isCustomerVisible !== false,
      imageUrl: item.imageUrl || '',
      eligiblePackageCategoriesText: (item.eligiblePackageCategories || []).join(', '),
      allergensText: (item.allergens || []).join(', '),
      description: item.description || '',
    });
    setMenuErrors({});
    setMenuModalOpen(true);
  };

  const handleSaveMenu = async (e) => {
    e.preventDefault();
    const errors = {};
    if (!menuForm.name.trim()) errors.name = 'Dish name is required.';
    if (Number(menuForm.pricePerServing) < 0) errors.pricePerServing = 'Price cannot be negative.';
    if (Number(menuForm.priceAdjustmentPerPlate) < 0) {
      errors.priceAdjustmentPerPlate = 'Price adjustment cannot be negative.';
    }
    if (Number(menuForm.servingRuleRatio) <= 0) {
      errors.servingRuleRatio = 'Serving ratio must be positive.';
    }
    setMenuErrors(errors);
    if (Object.keys(errors).length) return;

    const payload = {
      name: menuForm.name.trim(),
      category: menuForm.category,
      mealType: menuForm.mealType,
      pricePerServing: Number(menuForm.pricePerServing || 0),
      priceAdjustmentPerPlate: Number(menuForm.priceAdjustmentPerPlate || 0),
      servingRuleRatio: Number(menuForm.servingRuleRatio || 1),
      isVegetarian: Boolean(menuForm.isVegetarian),
      isAvailable: Boolean(menuForm.isAvailable),
      isCustomerVisible: Boolean(menuForm.isCustomerVisible),
      imageUrl: menuForm.imageUrl.trim(),
      eligiblePackageCategories: menuForm.eligiblePackageCategoriesText
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean),
      allergens: menuForm.allergensText
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
      description: menuForm.description.trim(),
    };

    setSavingMenu(true);
    try {
      if (editingMenu) {
        await menuApi.update(editingMenu.id, payload);
        addToast({ title: 'Menu item updated', message: payload.name, variant: 'success' });
      } else {
        await menuApi.create(payload);
        addToast({ title: 'Menu item created', message: payload.name, variant: 'success' });
      }
      setMenuModalOpen(false);
      await loadData();
    } catch (err) {
      addToast({ title: 'Failed to save menu item', message: err.message, variant: 'error' });
    } finally {
      setSavingMenu(false);
    }
  };

  const handleToggleArchive = async (item) => {
    try {
      await menuApi.archive(item.id, !item.isArchived);
      addToast({
        title: item.isArchived ? 'Menu item restored' : 'Menu item archived',
        message: item.name,
        variant: 'info',
      });
      await loadData();
    } catch (err) {
      addToast({ title: 'Action failed', message: err.message, variant: 'error' });
    }
  };

  const handleToggleCustomerVisibility = async (item) => {
    const nextVisible = item.isCustomerVisible === false;
    try {
      await menuApi.updateVisibility(item.id, { isCustomerVisible: nextVisible });
      addToast({
        title: nextVisible ? 'Shown on customer portal' : 'Hidden from customer portal',
        message: item.name,
        variant: 'info',
      });
      await loadData();
    } catch (err) {
      addToast({ title: 'Visibility update failed', message: err.message, variant: 'error' });
    }
  };

  const openCategoriesModal = () => {
    setCategoriesDraftText(foodCategories.join('\n'));
    setCategoryModalOpen(true);
  };

  const handleSaveCategories = async (e) => {
    e.preventDefault();
    const list = categoriesDraftText
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!list.length) {
      addToast({ title: 'Enter at least one category', variant: 'error' });
      return;
    }
    setSavingCategories(true);
    try {
      const res = await menuApi.updateCategories(list);
      setFoodCategories(res.data?.categories || list);
      setCategoryModalOpen(false);
      addToast({ title: 'Food categories saved', variant: 'success' });
      await loadData();
    } catch (err) {
      addToast({ title: 'Failed to update categories', message: err.message, variant: 'error' });
    } finally {
      setSavingCategories(false);
    }
  };

  // Package handlers
  const openAddPackage = () => {
    setEditingPackage(null);
    setPackageForm(EMPTY_PACKAGE_FORM);
    setPackageItemConfigs({});
    setPackageErrors({});
    setPackageModalOpen(true);
  };

  const openEditPackage = (pkg) => {
    setEditingPackage(pkg);
    setPackageForm({
      name: pkg.name || '',
      foodCategory: pkg.foodCategory || 'Standard Veg',
      dietaryType: pkg.dietaryType || 'veg',
      basePricePerPlate: String(pkg.basePricePerPlate ?? 0),
      minimumGuestCount: String(pkg.minimumGuestCount ?? 25),
      minSelectableItems: pkg.minSelectableItems ? String(pkg.minSelectableItems) : '',
      maxSelectableItems: pkg.maxSelectableItems ? String(pkg.maxSelectableItems) : '',
      imageUrl: pkg.imageUrl || '',
      description: pkg.description || '',
      isActive: pkg.isActive !== false,
      isCustomerVisible: pkg.isCustomerVisible !== false,
      displayOrder: String(pkg.displayOrder ?? 0),
    });
    const configMap = {};
    for (const item of pkg.items || pkg.defaultItems || []) {
      configMap[String(item.menuItemId)] = {
        selected: true,
        isMandatory: Boolean(item.isMandatory),
        removalCreditPerPlate: String(item.removalCreditPerPlate ?? 0),
        additionalPricePerPlate: String(item.additionalPricePerPlate ?? 0),
        replaceableGroup: item.replaceableGroup || '',
      };
    }
    setPackageItemConfigs(configMap);
    setPackageErrors({});
    setPackageModalOpen(true);
  };

  const handleSavePackage = async (e) => {
    e.preventDefault();
    const errors = {};
    if (!packageForm.name.trim()) errors.name = 'Package name is required.';
    if (!packageForm.foodCategory.trim()) errors.foodCategory = 'Package category is required.';
    if (Number(packageForm.basePricePerPlate) < 0) errors.basePricePerPlate = 'Price cannot be negative.';
    if (Number(packageForm.minimumGuestCount) < 1) errors.minimumGuestCount = 'Minimum guests must be at least 1.';
    setPackageErrors(errors);
    if (Object.keys(errors).length) return;

    const selectedItemsPayload = Object.entries(packageItemConfigs)
      .filter(([, cfg]) => cfg?.selected)
      .map(([menuItemId, cfg], idx) => ({
        menuItemId,
        isDefault: true,
        isMandatory: Boolean(cfg.isMandatory),
        removalCreditPerPlate: cfg.isMandatory ? 0 : Number(cfg.removalCreditPerPlate || 0),
        additionalPricePerPlate: Number(cfg.additionalPricePerPlate || 0),
        replaceableGroup: cfg.replaceableGroup || '',
        sortOrder: idx,
      }));

    const payload = {
      name: packageForm.name.trim(),
      foodCategory: packageForm.foodCategory.trim(),
      dietaryType: packageForm.dietaryType,
      basePricePerPlate: Number(packageForm.basePricePerPlate || 0),
      minimumGuestCount: Number(packageForm.minimumGuestCount || 25),
      minSelectableItems: packageForm.minSelectableItems ? Number(packageForm.minSelectableItems) : null,
      maxSelectableItems: packageForm.maxSelectableItems ? Number(packageForm.maxSelectableItems) : null,
      imageUrl: packageForm.imageUrl.trim(),
      description: packageForm.description.trim(),
      isActive: Boolean(packageForm.isActive),
      isCustomerVisible: Boolean(packageForm.isCustomerVisible),
      displayOrder: Number(packageForm.displayOrder || 0),
      items: selectedItemsPayload,
    };

    setSavingPackage(true);
    try {
      if (editingPackage) {
        await packagesApi.update(editingPackage.id, payload);
        await packagesApi.replaceItems(editingPackage.id, payload.items);
        addToast({ title: 'Catering package updated', message: payload.name, variant: 'success' });
      } else {
        await packagesApi.create(payload);
        addToast({ title: 'Catering package created', message: payload.name, variant: 'success' });
      }
      setPackageModalOpen(false);
      await loadData();
    } catch (err) {
      addToast({ title: 'Failed to save package', message: err.message, variant: 'error' });
    } finally {
      setSavingPackage(false);
    }
  };

  const handleTogglePackageStatus = async (pkg) => {
    try {
      await packagesApi.updateStatus(pkg.id, { isActive: !pkg.isActive });
      addToast({
        title: pkg.isActive ? 'Package deactivated' : 'Package activated',
        message: pkg.name,
        variant: 'info',
      });
      await loadData();
    } catch (err) {
      addToast({ title: 'Failed to update package status', message: err.message, variant: 'error' });
    }
  };

  // Recipe handlers
  const openAddRecipe = (linkedMenu = null) => {
    setEditingRecipe(null);
    setRecipeForm({
      ...EMPTY_RECIPE_FORM,
      name: linkedMenu ? linkedMenu.name : '',
      menuItemId: linkedMenu ? linkedMenu.id : '',
      category: linkedMenu?.category || 'Main Course',
      mealType: linkedMenu?.mealType || 'Lunch / Dinner',
      imageUrl: linkedMenu?.imageUrl || '',
      allergensText: linkedMenu?.allergens?.join(', ') || '',
    });
    setRecipeErrors({});
    setRecipeModalOpen(true);
  };

  const openEditRecipe = (recipe) => {
    setEditingRecipe(recipe);
    setRecipeForm({
      name: recipe.name,
      menuItemId: recipe.menuItemId || '',
      category: recipe.category || 'Main Course',
      mealType: recipe.mealType || 'Lunch / Dinner',
      baseYield: String(recipe.baseYield),
      servingUnit: recipe.servingUnit || 'plates',
      prepTimeMinutes: String(recipe.prepTimeMinutes || 45),
      imageUrl: recipe.imageUrl || '',
      allergensText: (recipe.allergens || []).join(', '),
      prepInstructions: recipe.prepInstructions || '',
      approvalStatus: recipe.approvalStatus || 'pending_approval',
      ingredients:
        recipe.ingredients?.length > 0
          ? recipe.ingredients.map((i) => ({
              name: i.name,
              quantity: String(i.quantity),
              unit: i.unit,
              unitCostSnapshot: String(i.unitCostSnapshot ?? 0),
            }))
          : [{ ...EMPTY_INGREDIENT_ROW }],
    });
    setRecipeErrors({});
    setRecipeModalOpen(true);
  };

  const handleIngredientChange = (index, field, value) => {
    setRecipeForm((prev) => ({
      ...prev,
      ingredients: prev.ingredients.map((row, idx) =>
        idx === index ? { ...row, [field]: value } : row
      ),
    }));
  };

  const handleSaveRecipe = async (e) => {
    e.preventDefault();
    const errors = {};
    if (!recipeForm.name.trim()) errors.name = 'Recipe name is required.';
    if (Number(recipeForm.baseYield) <= 0) errors.baseYield = 'Base yield must be greater than 0.';
    if (!recipeForm.servingUnit.trim()) errors.servingUnit = 'Serving unit is required.';
    if (Number(recipeForm.prepTimeMinutes) <= 0) {
      errors.prepTimeMinutes = 'Prep time must be positive.';
    }
    if (!recipeForm.prepInstructions.trim()) {
      errors.prepInstructions = 'Preparation instructions are required.';
    }
    const validIngredients = recipeForm.ingredients.filter(
      (i) => i.name.trim() && Number(i.quantity) > 0 && i.unit.trim()
    );
    if (!validIngredients.length) {
      errors.ingredients = 'Add at least one ingredient with name, positive quantity, and unit.';
    }
    setRecipeErrors(errors);
    if (Object.keys(errors).length) return;

    const payload = {
      name: recipeForm.name.trim(),
      menuItemId: recipeForm.menuItemId || null,
      category: recipeForm.category,
      mealType: recipeForm.mealType,
      baseYield: Number(recipeForm.baseYield),
      servingUnit: recipeForm.servingUnit.trim(),
      prepTimeMinutes: Number(recipeForm.prepTimeMinutes),
      imageUrl: (recipeForm.imageUrl || '').trim(),
      allergens: recipeForm.allergensText
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
      prepInstructions: recipeForm.prepInstructions.trim(),
      approvalStatus: recipeForm.approvalStatus,
      ingredients: validIngredients.map((i) => ({
        name: i.name.trim(),
        quantity: Number(i.quantity),
        unit: i.unit.trim(),
        unitCostSnapshot: Number(i.unitCostSnapshot || 0),
      })),
    };

    setSavingRecipe(true);
    try {
      if (editingRecipe) {
        await recipesApi.update(editingRecipe.id, payload);
        addToast({ title: 'Recipe updated', message: payload.name, variant: 'success' });
      } else {
        await recipesApi.create(payload);
        addToast({ title: 'Recipe created', message: payload.name, variant: 'success' });
      }
      setRecipeModalOpen(false);
      await loadData();
    } catch (err) {
      addToast({ title: 'Failed to save recipe', message: err.message, variant: 'error' });
    } finally {
      setSavingRecipe(false);
    }
  };

  const handleRecipeApproval = async (recipeId, status) => {
    try {
      await recipesApi.decideApproval(recipeId, status);
      addToast({
        title: status === 'approved' ? 'Recipe approved' : 'Recipe rejected',
        message:
          status === 'approved'
            ? 'This recipe is now active for automated ingredient calculations.'
            : 'Recipe excluded from automated calculations.',
        variant: status === 'approved' ? 'success' : 'warning',
      });
      await loadData();
    } catch (err) {
      addToast({ title: 'Approval update failed', message: err.message, variant: 'error' });
    }
  };

  if (loadError) {
    return (
      <div className="cf-stack">
        <PageHeader
          title="Menu & Recipes"
          subtitle="Manage catering dishes, standardized recipes, and calculation approvals."
          breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Menu & Recipes' }]}
        />
        <Card>
          <CardBody>
            <ErrorState title="Could not load Menu & Recipes" message={loadError} onRetry={loadData} />
          </CardBody>
        </Card>
      </div>
    );
  }

  return (
    <div className="cf-stack">
      <PageHeader
        title="Menu & Recipes"
        subtitle="Standardized catering catalogue, approved recipes, yields, and serving rules."
        breadcrumbs={[{ label: 'CaterFlow AI', to: '/dashboard' }, { label: 'Menu & Recipes' }]}
        actions={
          canEdit && (
            <>
              <Button variant="ghost" leftIcon={<FolderTree size={16} />} onClick={openCategoriesModal}>
                Categories
              </Button>
              <Button variant="outline" leftIcon={<Plus size={16} />} onClick={openAddPackage}>
                Add Package
              </Button>
              <Button variant="outline" leftIcon={<Plus size={16} />} onClick={() => openAddRecipe()}>
                Add Recipe
              </Button>
              <Button variant="primary" leftIcon={<Plus size={16} />} onClick={openAddMenu}>
                Add Dish
              </Button>
            </>
          )
        }
      />

      <Tabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'menu', label: 'Menu Catalogue', icon: UtensilsCrossed, count: menuItems.length },
          { id: 'packages', label: 'Catering Packages', icon: Package, count: packages.length },
          { id: 'recipes', label: 'Recipes', icon: BookOpen, count: recipes.length },
        ]}
      />

      <Card>
        <CardBody>
          <div className="cf-toolbar">
            <div className="cf-toolbar__filters">
              <div style={{ minWidth: 240, flex: '1 1 240px' }}>
                <SearchField
                  id="menu-search"
                  label="Search menu, packages, or recipes"
                  placeholder={
                    activeTab === 'menu'
                      ? 'Search dishes, categories, descriptions...'
                      : activeTab === 'packages'
                        ? 'Search packages by name or tier...'
                        : 'Search recipes or ingredients...'
                  }
                  value={search}
                  onChange={setSearch}
                />
              </div>

              {activeTab === 'menu' ? (
                <>
                  <Select
                    aria-label="Filter by category"
                    style={{ width: 185 }}
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                  >
                    <option value="all">All Categories</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </Select>
                  <Button
                    variant={includeArchived ? 'primary' : 'outline'}
                    onClick={() => setIncludeArchived((p) => !p)}
                  >
                    {includeArchived ? 'Showing Archived' : 'Show Archived'}
                  </Button>
                </>
              ) : activeTab === 'recipes' ? (
                <Select
                  aria-label="Filter by approval status"
                  style={{ width: 200 }}
                  value={approvalFilter}
                  onChange={(e) => setApprovalFilter(e.target.value)}
                >
                  <option value="all">All Approval States</option>
                  <option value="approved">Approved (Active)</option>
                  <option value="pending_approval">Pending Approval</option>
                  <option value="draft">Draft</option>
                  <option value="rejected">Rejected</option>
                </Select>
              ) : null}
            </div>
          </div>
        </CardBody>
      </Card>

      {activeTab === 'menu' ? (
        <Table
          loading={loading}
          keyField="id"
          columns={[
            {
              key: 'name',
              header: 'Dish',
              render: (row) => (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <FoodImage src={row.imageUrl} alt={row.name} kind="dish" compact />
                  <div>
                    <div style={{ fontWeight: 'var(--font-semibold)' }}>{row.name}</div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                      {row.category} • {row.mealType}
                    </div>
                  </div>
                </div>
              ),
            },
            {
              key: 'pricePerServing',
              header: 'Price / Serving',
              render: (row) => formatCurrency(row.pricePerServing),
            },
            {
              key: 'servingRuleRatio',
              header: 'Serving Rule',
              render: (row) => `${row.servingRuleRatio || 1}x per guest`,
            },
            {
              key: 'recipe',
              header: 'Linked Recipe',
              render: (row) => {
                const linked =
                  row.recipe || recipes.find((r) => String(r.menuItemId) === String(row.id));
                if (!linked) {
                  return canEdit ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openAddRecipe(row)}
                    >
                      + Add Recipe
                    </Button>
                  ) : (
                    <Badge variant="danger">Missing Recipe</Badge>
                  );
                }
                return (
                  <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
                    <Badge variant={getStatusBadgeVariant(linked.approvalStatus)} dot>
                      {formatLabel(linked.approvalStatus)}
                    </Badge>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setSelectedRecipeId(linked.id)}
                    >
                      View
                    </Button>
                  </div>
                );
              },
            },
            {
              key: 'status',
              header: 'Portal / Status',
              render: (row) => (
                <div className="cf-row-wrap" style={{ gap: 6 }}>
                  {row.isArchived ? (
                    <Badge variant="neutral">Archived</Badge>
                  ) : (
                    <Badge variant="success" dot>
                      Active
                    </Badge>
                  )}
                  <Badge variant={row.isCustomerVisible !== false ? 'info' : 'warning'}>
                    {row.isCustomerVisible !== false ? 'Portal Visible' : 'Portal Hidden'}
                  </Badge>
                </div>
              ),
            },
            ...(canEdit
              ? [
                  {
                    key: 'actions',
                    header: 'Actions',
                    render: (row) => (
                      <div className="cf-row-wrap" style={{ gap: 'var(--space-1)' }}>
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          aria-label={
                            row.isCustomerVisible !== false
                              ? `Hide ${row.name} from customer portal`
                              : `Show ${row.name} on customer portal`
                          }
                          onClick={() => handleToggleCustomerVisibility(row)}
                        >
                          {row.isCustomerVisible !== false ? <Eye size={15} /> : <EyeOff size={15} />}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          aria-label={`Edit ${row.name}`}
                          onClick={() => openEditMenu(row)}
                        >
                          <Pencil size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          aria-label={row.isArchived ? `Restore ${row.name}` : `Archive ${row.name}`}
                          onClick={() => handleToggleArchive(row)}
                        >
                          {row.isArchived ? <RotateCcw size={15} /> : <Archive size={15} />}
                        </Button>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
          data={filteredMenu}
          emptyTitle="No menu items yet"
          emptyDescription="Create dishes in your catering catalogue, then attach approved recipes."
        />
      ) : activeTab === 'packages' ? (
        loading ? (
          <Card>
            <CardBody>Loading catering packages...</CardBody>
          </Card>
        ) : filteredPackages.length === 0 ? (
          <Card>
            <CardBody>
              <EmptyState
                icon={Package}
                title="No catering packages configured"
                description="Create Standard Veg, Premium Veg, Non-Veg, or Custom packages for your customer portal."
                action={
                  canEdit && (
                    <Button variant="primary" onClick={openAddPackage}>
                      Add Package
                    </Button>
                  )
                }
              />
            </CardBody>
          </Card>
        ) : (
          <div className="cf-grid-2">
            {filteredPackages.map((pkg) => (
              <Card key={pkg.id}>
                <CardHeader
                  title={pkg.name}
                  description={`${pkg.foodCategory} • Min ${pkg.minimumGuestCount} guests • ${(pkg.items || pkg.defaultItems || []).length} default dishes`}
                  actions={
                    canEdit && (
                      <div className="cf-row-wrap" style={{ gap: 'var(--space-1)' }}>
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          aria-label={pkg.isActive ? `Deactivate ${pkg.name}` : `Activate ${pkg.name}`}
                          onClick={() => handleTogglePackageStatus(pkg)}
                        >
                          <Power size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          aria-label={`Edit ${pkg.name}`}
                          onClick={() => openEditPackage(pkg)}
                        >
                          <Pencil size={15} />
                        </Button>
                      </div>
                    )
                  }
                />
                <CardBody>
                  <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
                    <div style={{ borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
                      <FoodImage
                        src={pkg.imageUrl}
                        alt={pkg.name}
                        kind="package"
                        aspectRatio="16 / 9"
                      />
                    </div>
                    <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                      <div className="cf-row-wrap" style={{ gap: 6 }}>
                        <Badge variant={pkg.isActive ? 'success' : 'neutral'} dot>
                          {pkg.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                        <Badge variant={pkg.dietaryType === 'veg' ? 'success' : pkg.dietaryType === 'non_veg' ? 'danger' : 'info'}>
                          {pkg.dietaryType === 'veg'
                            ? 'Pure Veg'
                            : pkg.dietaryType === 'non_veg'
                              ? 'Non-Veg'
                              : 'Mixed / Custom'}
                        </Badge>
                        <Badge variant={pkg.isCustomerVisible ? 'info' : 'warning'}>
                          {pkg.isCustomerVisible ? 'Portal Visible' : 'Hidden'}
                        </Badge>
                      </div>
                      <strong style={{ fontSize: 'var(--text-md)' }}>
                        {formatCurrency(pkg.basePricePerPlate)} / plate
                      </strong>
                    </div>
                    <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)' }}>
                      {pkg.description}
                    </p>
                    <div className="cf-row-wrap" style={{ gap: 6 }}>
                      {(pkg.items || pkg.defaultItems || []).map((item) => (
                        <Badge key={item.menuItemId} variant="neutral">
                          {item.menuItem?.name || item.name}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </CardBody>
              </Card>
            ))}
          </div>
        )
      ) : loading ? (
        <Card>
          <CardBody>Loading recipes...</CardBody>
        </Card>
      ) : filteredRecipes.length === 0 ? (
        <Card>
          <CardBody>
            <EmptyState
              icon={BookOpen}
              title="No recipes found"
              description="Add a standardized recipe with base yield and ingredient quantities."
              action={
                canEdit && (
                  <Button variant="primary" onClick={() => openAddRecipe()}>
                    Add Recipe
                  </Button>
                )
              }
            />
          </CardBody>
        </Card>
      ) : (
        <div className="cf-grid-2">
          {filteredRecipes.map((recipe) => {
            const perServing = recipe.baseYield
              ? (recipe.estimatedBatchCost || 0) / recipe.baseYield
              : 0;
            return (
              <Card key={recipe.id}>
                <CardHeader
                  title={recipe.name}
                  description={`Base Yield: ${recipe.baseYield} ${recipe.servingUnit} • Prep: ${recipe.prepTimeMinutes} min`}
                  actions={
                    <div className="cf-row-wrap" style={{ gap: 'var(--space-1)' }}>
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="sm"
                          iconOnly
                          aria-label={`Edit ${recipe.name}`}
                          onClick={() => openEditRecipe(recipe)}
                        >
                          <Pencil size={15} />
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedRecipeId(recipe.id)}
                      >
                        Details
                      </Button>
                    </div>
                  }
                />
                <CardBody>
                  <div className="cf-stack" style={{ gap: 'var(--space-3)' }}>
                    <div style={{ borderRadius: 'var(--radius-md)', overflow: 'hidden' }}>
                      <FoodImage
                        src={recipe.imageUrl}
                        alt={recipe.name}
                        kind="recipe"
                        aspectRatio="16 / 9"
                      />
                    </div>
                    <div className="cf-row-wrap" style={{ justifyContent: 'space-between' }}>
                      <Badge variant={getStatusBadgeVariant(recipe.approvalStatus)} dot>
                        {formatLabel(recipe.approvalStatus)}
                      </Badge>
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                        Est. Cost: {formatCurrency(recipe.estimatedBatchCost)} (
                        {formatCurrency(perServing)}/serving)
                      </span>
                    </div>

                    <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
                      <Badge variant="neutral">{recipe.ingredients.length} ingredients</Badge>
                      {recipe.allergens?.length > 0 ? (
                        recipe.allergens.map((alg) => (
                          <Badge key={alg} variant="warning">
                            Allergen: {alg}
                          </Badge>
                        ))
                      ) : (
                        <Badge variant="success">No declared allergens</Badge>
                      )}
                    </div>
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      {/* Recipe Details Drawer */}
      <DetailDrawer
        isOpen={Boolean(selectedRecipe)}
        onClose={() => setSelectedRecipeId(null)}
        title={selectedRecipe?.name || ''}
        subtitle={
          selectedRecipe
            ? `Base Yield: ${selectedRecipe.baseYield} ${selectedRecipe.servingUnit} • Prep Time: ${selectedRecipe.prepTimeMinutes} mins`
            : ''
        }
        footer={
          selectedRecipe &&
          canEdit && (
            <>
              {selectedRecipe.approvalStatus !== 'rejected' && (
                <Button
                  variant="danger"
                  leftIcon={<XCircle size={15} />}
                  onClick={() => handleRecipeApproval(selectedRecipe.id, 'rejected')}
                >
                  Reject
                </Button>
              )}
              {selectedRecipe.approvalStatus !== 'approved' && (
                <Button
                  variant="primary"
                  leftIcon={<CheckCircle2 size={15} />}
                  onClick={() => handleRecipeApproval(selectedRecipe.id, 'approved')}
                >
                  Approve Recipe
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  const target = selectedRecipe;
                  setSelectedRecipeId(null);
                  openEditRecipe(target);
                }}
              >
                Edit
              </Button>
            </>
          )
        }
      >
        {selectedRecipe && (
          <div className="cf-stack" style={{ gap: 'var(--space-5)' }}>
            <div style={{ borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
              <FoodImage
                src={selectedRecipe.imageUrl}
                alt={selectedRecipe.name}
                kind="recipe"
                aspectRatio="16 / 9"
                lazy={false}
              />
            </div>
            <div className="cf-row-wrap" style={{ gap: 'var(--space-2)' }}>
              <Badge variant={getStatusBadgeVariant(selectedRecipe.approvalStatus)} dot>
                {formatLabel(selectedRecipe.approvalStatus)}
              </Badge>
              <Badge variant="neutral">
                <Clock size={12} /> {selectedRecipe.prepTimeMinutes} min prep
              </Badge>
            </div>

            {selectedRecipe.approvalStatus !== 'approved' && (
              <div
                style={{
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-warning-bg)',
                  border: '1px solid var(--color-warning-border)',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-warning)',
                }}
              >
                Only <strong>Approved</strong> recipes are used by the automated ingredient
                calculation engine.
              </div>
            )}

            <div>
              <div className="cf-detail-item__label" style={{ marginBottom: 8 }}>
                Base Ingredients (for {selectedRecipe.baseYield} {selectedRecipe.servingUnit})
              </div>
              <Table
                keyField="name"
                columns={[
                  { key: 'name', header: 'Ingredient' },
                  {
                    key: 'quantity',
                    header: 'Quantity',
                    render: (r) => `${r.quantity} ${r.unit}`,
                  },
                  {
                    key: 'cost',
                    header: 'Est. Cost',
                    render: (r) => formatCurrency((r.quantity || 0) * (r.unitCostSnapshot || 0)),
                  },
                ]}
                data={selectedRecipe.ingredients}
              />
            </div>

            <div>
              <div className="cf-detail-item__label" style={{ marginBottom: 6 }}>
                Preparation Instructions
              </div>
              <p style={{ margin: 0, fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
                {selectedRecipe.prepInstructions}
              </p>
            </div>
          </div>
        )}
      </DetailDrawer>

      {/* Add / Edit Menu Item Modal */}
      <Modal
        isOpen={menuModalOpen}
        onClose={() => setMenuModalOpen(false)}
        title={editingMenu ? `Edit Dish — ${editingMenu.name}` : 'Add Menu Dish'}
        footer={
          <>
            <Button variant="outline" onClick={() => setMenuModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={savingMenu} onClick={handleSaveMenu}>
              {editingMenu ? 'Save Dish' : 'Create Dish'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveMenu} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          <div className="cf-form-grid">
            <FormField id="menu-name" label="Dish Name" required error={menuErrors.name}>
              <Input
                id="menu-name"
                value={menuForm.name}
                error={Boolean(menuErrors.name)}
                onChange={(e) => setMenuForm({ ...menuForm, name: e.target.value })}
              />
            </FormField>
            <FormField id="menu-cat" label="Category">
              <Select
                id="menu-cat"
                value={menuForm.category}
                onChange={(e) => setMenuForm({ ...menuForm, category: e.target.value })}
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField
              id="menu-price"
              label="Price per Serving (₹)"
              error={menuErrors.pricePerServing}
            >
              <Input
                id="menu-price"
                type="number"
                min="0"
                value={menuForm.pricePerServing}
                onChange={(e) => setMenuForm({ ...menuForm, pricePerServing: e.target.value })}
              />
            </FormField>
            <FormField
              id="menu-price-adj"
              label="Portal Package Adjustment (₹/plate)"
              error={menuErrors.priceAdjustmentPerPlate}
            >
              <Input
                id="menu-price-adj"
                type="number"
                min="0"
                value={menuForm.priceAdjustmentPerPlate}
                onChange={(e) =>
                  setMenuForm({ ...menuForm, priceAdjustmentPerPlate: e.target.value })
                }
              />
            </FormField>
            <FormField
              id="menu-ratio"
              label="Serving Rule Ratio"
              error={menuErrors.servingRuleRatio}
              hint="1 = 1 serving per guest"
            >
              <Input
                id="menu-ratio"
                type="number"
                step="0.1"
                min="0.1"
                value={menuForm.servingRuleRatio}
                onChange={(e) => setMenuForm({ ...menuForm, servingRuleRatio: e.target.value })}
              />
            </FormField>
            <FormField id="menu-dietary" label="Dietary Classification">
              <Select
                id="menu-dietary"
                value={menuForm.isVegetarian ? 'veg' : 'non_veg'}
                onChange={(e) => setMenuForm({ ...menuForm, isVegetarian: e.target.value === 'veg' })}
              >
                <option value="veg">Pure Vegetarian (Veg)</option>
                <option value="non_veg">Non-Vegetarian (Non-Veg)</option>
              </Select>
            </FormField>
          </div>
          <ImageUrlField
            id="menu-image"
            label="Dish Photograph URL"
            kind="dish"
            itemName={menuForm.name}
            itemCategory={menuForm.category}
            isVegetarian={menuForm.isVegetarian}
            value={menuForm.imageUrl}
            onChange={(nextUrl) => setMenuForm((prev) => ({ ...prev, imageUrl: nextUrl }))}
          />
          <FormField id="menu-pkg-cats" label="Eligible Package Tiers (comma-separated)">
            <Input
              id="menu-pkg-cats"
              value={menuForm.eligiblePackageCategoriesText}
              onChange={(e) =>
                setMenuForm({ ...menuForm, eligiblePackageCategoriesText: e.target.value })
              }
              placeholder="Standard Veg, Premium Veg"
            />
          </FormField>
          <div className="cf-row-wrap" style={{ gap: 'var(--space-5)' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
              <input
                type="checkbox"
                checked={menuForm.isCustomerVisible}
                onChange={(e) => setMenuForm({ ...menuForm, isCustomerVisible: e.target.checked })}
              />
              Visible on Customer Portal
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
              <input
                type="checkbox"
                checked={menuForm.isAvailable}
                onChange={(e) => setMenuForm({ ...menuForm, isAvailable: e.target.checked })}
              />
              Currently Available
            </label>
          </div>
          <FormField id="menu-allergens" label="Allergens (comma-separated)">
            <Input
              id="menu-allergens"
              value={menuForm.allergensText}
              onChange={(e) => setMenuForm({ ...menuForm, allergensText: e.target.value })}
              placeholder="Dairy, Peanuts"
            />
          </FormField>
          <FormField id="menu-desc" label="Description">
            <Textarea
              id="menu-desc"
              value={menuForm.description}
              onChange={(e) => setMenuForm({ ...menuForm, description: e.target.value })}
            />
          </FormField>
        </form>
      </Modal>

      {/* Add / Edit Recipe Modal */}
      <Modal
        isOpen={recipeModalOpen}
        onClose={() => setRecipeModalOpen(false)}
        title={editingRecipe ? `Edit Recipe — ${editingRecipe.name}` : 'Create Standardized Recipe'}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setRecipeModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={savingRecipe} onClick={handleSaveRecipe}>
              {editingRecipe ? 'Save Recipe' : 'Create Recipe'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveRecipe} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          <div className="cf-form-grid">
            <FormField id="rec-name" label="Recipe Name" required error={recipeErrors.name}>
              <Input
                id="rec-name"
                value={recipeForm.name}
                error={Boolean(recipeErrors.name)}
                onChange={(e) => setRecipeForm({ ...recipeForm, name: e.target.value })}
              />
            </FormField>
            <FormField id="rec-menu" label="Menu Item Reference">
              <Select
                id="rec-menu"
                value={recipeForm.menuItemId}
                onChange={(e) => setRecipeForm({ ...recipeForm, menuItemId: e.target.value })}
              >
                <option value="">-- Optional Menu Link --</option>
                {menuItems.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField id="rec-yield" label="Base Yield" required error={recipeErrors.baseYield}>
              <Input
                id="rec-yield"
                type="number"
                min="1"
                value={recipeForm.baseYield}
                onChange={(e) => setRecipeForm({ ...recipeForm, baseYield: e.target.value })}
              />
            </FormField>
            <FormField
              id="rec-unit"
              label="Serving Unit"
              required
              error={recipeErrors.servingUnit}
            >
              <Input
                id="rec-unit"
                value={recipeForm.servingUnit}
                onChange={(e) => setRecipeForm({ ...recipeForm, servingUnit: e.target.value })}
              />
            </FormField>
            <FormField
              id="rec-time"
              label="Preparation Time (Minutes)"
              required
              error={recipeErrors.prepTimeMinutes}
            >
              <Input
                id="rec-time"
                type="number"
                min="1"
                value={recipeForm.prepTimeMinutes}
                onChange={(e) => setRecipeForm({ ...recipeForm, prepTimeMinutes: e.target.value })}
              />
            </FormField>
            <FormField id="rec-approval" label="Approval Status">
              <Select
                id="rec-approval"
                value={recipeForm.approvalStatus}
                onChange={(e) => setRecipeForm({ ...recipeForm, approvalStatus: e.target.value })}
              >
                <option value="draft">Draft</option>
                <option value="pending_approval">Pending Approval</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
              </Select>
            </FormField>
          </div>

          <ImageUrlField
            id="rec-image"
            label="Recipe Photograph URL"
            kind="recipe"
            itemName={recipeForm.name}
            itemCategory={recipeForm.category}
            value={recipeForm.imageUrl}
            onChange={(nextUrl) => setRecipeForm((prev) => ({ ...prev, imageUrl: nextUrl }))}
          />

          <FormField id="rec-allergens" label="Allergen Information (comma-separated)">
            <Input
              id="rec-allergens"
              value={recipeForm.allergensText}
              onChange={(e) => setRecipeForm({ ...recipeForm, allergensText: e.target.value })}
              placeholder="Dairy, Tree Nuts, Peanuts"
            />
          </FormField>

          <FormField id="rec-ing" label="Ingredients" required error={recipeErrors.ingredients}>
            <div className="cf-stack" style={{ gap: 'var(--space-2)' }}>
              {recipeForm.ingredients.map((row, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '2fr 1fr 0.8fr 1fr auto',
                    gap: 'var(--space-2)',
                    alignItems: 'center',
                  }}
                >
                  <Input
                    aria-label="Ingredient name"
                    placeholder="Ingredient"
                    value={row.name}
                    onChange={(e) => handleIngredientChange(idx, 'name', e.target.value)}
                  />
                  <Input
                    aria-label="Quantity"
                    type="number"
                    step="0.01"
                    placeholder="Qty"
                    value={row.quantity}
                    onChange={(e) => handleIngredientChange(idx, 'quantity', e.target.value)}
                  />
                  <Input
                    aria-label="Unit"
                    placeholder="kg/g/L/ml"
                    value={row.unit}
                    onChange={(e) => handleIngredientChange(idx, 'unit', e.target.value)}
                  />
                  <Input
                    aria-label="Unit cost"
                    type="number"
                    placeholder="₹/unit"
                    value={row.unitCostSnapshot}
                    onChange={(e) =>
                      handleIngredientChange(idx, 'unitCostSnapshot', e.target.value)
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    aria-label="Remove ingredient"
                    onClick={() =>
                      setRecipeForm((prev) => ({
                        ...prev,
                        ingredients:
                          prev.ingredients.length > 1
                            ? prev.ingredients.filter((_, i) => i !== idx)
                            : prev.ingredients,
                      }))
                    }
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setRecipeForm((prev) => ({
                      ...prev,
                      ingredients: [...prev.ingredients, { ...EMPTY_INGREDIENT_ROW }],
                    }))
                  }
                >
                  + Add Ingredient Row
                </Button>
              </div>
            </div>
          </FormField>

          <FormField
            id="rec-prep"
            label="Preparation Instructions"
            required
            error={recipeErrors.prepInstructions}
          >
            <Textarea
              id="rec-prep"
              value={recipeForm.prepInstructions}
              error={Boolean(recipeErrors.prepInstructions)}
              onChange={(e) => setRecipeForm({ ...recipeForm, prepInstructions: e.target.value })}
            />
          </FormField>
        </form>
      </Modal>

      {/* Manage Food Categories Modal */}
      <Modal
        isOpen={categoryModalOpen}
        onClose={() => setCategoryModalOpen(false)}
        title="Manage Customer Food Categories"
        footer={
          <>
            <Button variant="outline" onClick={() => setCategoryModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={savingCategories} onClick={handleSaveCategories}>
              Save Categories
            </Button>
          </>
        }
      >
        <form onSubmit={handleSaveCategories} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          <FormField
            id="food-categories-list"
            label="Categories (one per line or comma-separated)"
            hint="These categories organize your Menu & Customer Food Catalogue."
          >
            <Textarea
              id="food-categories-list"
              rows={8}
              value={categoriesDraftText}
              onChange={(e) => setCategoriesDraftText(e.target.value)}
            />
          </FormField>
        </form>
      </Modal>

      {/* Add / Edit Catering Package Modal */}
      <Modal
        isOpen={packageModalOpen}
        onClose={() => setPackageModalOpen(false)}
        title={editingPackage ? `Edit Package — ${editingPackage.name}` : 'Create Catering Package'}
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setPackageModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={savingPackage} onClick={handleSavePackage}>
              {editingPackage ? 'Save Package' : 'Create Package'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSavePackage} className="cf-stack" style={{ gap: 'var(--space-4)' }}>
          <div className="cf-form-grid">
            <FormField id="pkg-name" label="Package Name" required error={packageErrors.name}>
              <Input
                id="pkg-name"
                value={packageForm.name}
                error={Boolean(packageErrors.name)}
                onChange={(e) => setPackageForm({ ...packageForm, name: e.target.value })}
              />
            </FormField>
            <FormField
              id="pkg-cat"
              label="Package Tier Label"
              required
              error={packageErrors.foodCategory}
            >
              <Input
                id="pkg-cat"
                value={packageForm.foodCategory}
                error={Boolean(packageErrors.foodCategory)}
                onChange={(e) => setPackageForm({ ...packageForm, foodCategory: e.target.value })}
                placeholder="e.g., Standard Veg, Premium Non-Veg"
              />
            </FormField>
            <FormField id="pkg-diet" label="Dietary Type">
              <Select
                id="pkg-diet"
                value={packageForm.dietaryType}
                onChange={(e) => setPackageForm({ ...packageForm, dietaryType: e.target.value })}
              >
                <option value="veg">Pure Veg</option>
                <option value="non_veg">Non-Veg</option>
                <option value="mixed">Mixed / Custom Package</option>
              </Select>
            </FormField>
            <FormField
              id="pkg-price"
              label="Base Price / Plate (₹)"
              required
              error={packageErrors.basePricePerPlate}
            >
              <Input
                id="pkg-price"
                type="number"
                min="0"
                value={packageForm.basePricePerPlate}
                onChange={(e) => setPackageForm({ ...packageForm, basePricePerPlate: e.target.value })}
              />
            </FormField>
            <FormField
              id="pkg-guests"
              label="Minimum Guest Count"
              required
              error={packageErrors.minimumGuestCount}
            >
              <Input
                id="pkg-guests"
                type="number"
                min="1"
                value={packageForm.minimumGuestCount}
                onChange={(e) => setPackageForm({ ...packageForm, minimumGuestCount: e.target.value })}
              />
            </FormField>
            <FormField id="pkg-min-items" label="Min Selectable Dishes (Optional)">
              <Input
                id="pkg-min-items"
                type="number"
                min="1"
                value={packageForm.minSelectableItems}
                onChange={(e) =>
                  setPackageForm({ ...packageForm, minSelectableItems: e.target.value })
                }
                placeholder="No minimum"
              />
            </FormField>
            <FormField id="pkg-max-items" label="Max Selectable Dishes (Optional)">
              <Input
                id="pkg-max-items"
                type="number"
                min="1"
                value={packageForm.maxSelectableItems}
                onChange={(e) =>
                  setPackageForm({ ...packageForm, maxSelectableItems: e.target.value })
                }
                placeholder="No maximum"
              />
            </FormField>
          </div>

          <ImageUrlField
            id="pkg-image"
            label="Package Cover Photograph URL"
            kind="package"
            itemName={packageForm.name}
            dietaryType={packageForm.dietaryType}
            value={packageForm.imageUrl}
            onChange={(nextUrl) => setPackageForm((prev) => ({ ...prev, imageUrl: nextUrl }))}
          />

          <div className="cf-row-wrap" style={{ gap: 'var(--space-5)' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
              <input
                type="checkbox"
                checked={packageForm.isActive}
                onChange={(e) => setPackageForm({ ...packageForm, isActive: e.target.checked })}
              />
              Package Active
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)' }}>
              <input
                type="checkbox"
                checked={packageForm.isCustomerVisible}
                onChange={(e) =>
                  setPackageForm({ ...packageForm, isCustomerVisible: e.target.checked })
                }
              />
              Visible on Customer Portal
            </label>
          </div>

          <FormField id="pkg-desc" label="Package Description">
            <Textarea
              id="pkg-desc"
              value={packageForm.description}
              onChange={(e) => setPackageForm({ ...packageForm, description: e.target.value })}
            />
          </FormField>

          <FormField label="Default Package Menu Items & Customization Rules">
            <div
              style={{
                maxHeight: 260,
                overflowY: 'auto',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-3)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              {menuItems
                .filter((m) => !m.isArchived)
                .map((dish) => {
                  const dishId = String(dish.id);
                  const cfg = packageItemConfigs[dishId] || {
                    selected: false,
                    isMandatory: false,
                    removalCreditPerPlate: '0',
                    additionalPricePerPlate: '0',
                    replaceableGroup: dish.category || '',
                  };

                  return (
                    <div
                      key={dish.id}
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '6px 8px',
                        borderRadius: 'var(--radius-sm)',
                        background: cfg.selected ? 'var(--color-primary-soft)' : 'transparent',
                        border: '1px solid var(--color-border)',
                      }}
                    >
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          fontSize: 'var(--text-xs)',
                          fontWeight: 600,
                          cursor: 'pointer',
                          minWidth: 200,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={cfg.selected}
                          onChange={(e) =>
                            setPackageItemConfigs((prev) => ({
                              ...prev,
                              [dishId]: { ...cfg, selected: e.target.checked },
                            }))
                          }
                        />
                        <span>
                          {dish.name} ({dish.isVegetarian ? 'Veg' : 'Non-Veg'})
                        </span>
                      </label>

                      {cfg.selected && (
                        <div className="cf-row-wrap" style={{ gap: 10, alignItems: 'center', fontSize: 'var(--text-xs)' }}>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <input
                              type="checkbox"
                              checked={cfg.isMandatory}
                              onChange={(e) =>
                                setPackageItemConfigs((prev) => ({
                                  ...prev,
                                  [dishId]: { ...cfg, isMandatory: e.target.checked },
                                }))
                              }
                            />
                            Required
                          </label>
                          {!cfg.isMandatory && (
                            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              Credit ₹:
                              <input
                                type="number"
                                min="0"
                                style={{ width: 64, padding: '2px 6px' }}
                                value={cfg.removalCreditPerPlate}
                                onChange={(e) =>
                                  setPackageItemConfigs((prev) => ({
                                    ...prev,
                                    [dishId]: { ...cfg, removalCreditPerPlate: e.target.value },
                                  }))
                                }
                              />
                            </label>
                          )}
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            Upgrade ₹:
                            <input
                              type="number"
                              min="0"
                              style={{ width: 64, padding: '2px 6px' }}
                              value={cfg.additionalPricePerPlate}
                              onChange={(e) =>
                                setPackageItemConfigs((prev) => ({
                                  ...prev,
                                  [dishId]: { ...cfg, additionalPricePerPlate: e.target.value },
                                }))
                              }
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </FormField>
        </form>
      </Modal>
    </div>
  );
}
