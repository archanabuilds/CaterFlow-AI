import { createContext, useCallback, useMemo, useState } from 'react';
import { INITIAL_ORDERS } from '../data/mockOrders';
import { INITIAL_MENU_RECIPES } from '../data/mockMenuRecipes';
import { INITIAL_INVENTORY, INITIAL_STOCK_HISTORY } from '../data/mockInventory';
import {
  INITIAL_PURCHASE_HISTORY,
  INITIAL_PURCHASE_REQUESTS,
  INITIAL_SUPPLIERS,
} from '../data/mockProcurement';
import { INITIAL_STAFF, INITIAL_TASKS } from '../data/mockStaffTasks';
import { INITIAL_SETTINGS } from '../data/mockSettings';

export const CateringDataContext = createContext(null);

export function CateringDataProvider({ children }) {
  const [orders, setOrders] = useState(INITIAL_ORDERS);
  const [recipes, setRecipes] = useState(INITIAL_MENU_RECIPES);
  const [inventory, setInventory] = useState(INITIAL_INVENTORY);
  const [stockHistory, setStockHistory] = useState(INITIAL_STOCK_HISTORY);
  const [suppliers, setSuppliers] = useState(INITIAL_SUPPLIERS);
  const [purchaseRequests, setPurchaseRequests] = useState(INITIAL_PURCHASE_REQUESTS);
  const [purchaseHistory, setPurchaseHistory] = useState(INITIAL_PURCHASE_HISTORY);
  const [staff, setStaff] = useState(INITIAL_STAFF);
  const [tasks, setTasks] = useState(INITIAL_TASKS);
  const [settings, setSettings] = useState(INITIAL_SETTINGS);
  const [readNotificationIds, setReadNotificationIds] = useState([]);

  // Orders actions
  const addOrder = useCallback((orderInput) => {
    const newOrder = {
      ...orderInput,
      id: `ORD-2026-${Math.floor(106 + Math.random() * 890)}`,
    };
    setOrders((prev) => [newOrder, ...prev]);
    return newOrder;
  }, []);

  const updateOrder = useCallback((id, updates) => {
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, ...updates } : o)));
  }, []);

  const updateOrderStatus = useCallback((id, orderStatus) => {
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, orderStatus } : o)));
  }, []);

  const cancelOrder = useCallback((id) => {
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, orderStatus: 'cancelled' } : o)));
  }, []);

  // Menu & Recipes actions
  const addRecipe = useCallback((recipeInput) => {
    const newRecipe = {
      ...recipeInput,
      id: `REC-${Math.floor(106 + Math.random() * 890)}`,
    };
    setRecipes((prev) => [newRecipe, ...prev]);
    return newRecipe;
  }, []);

  const updateRecipe = useCallback((id, updates) => {
    setRecipes((prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)));
  }, []);

  // Inventory actions
  const addIngredient = useCallback((ingredientInput) => {
    const newItem = {
      ...ingredientInput,
      id: `ING-${Math.floor(16 + Math.random() * 80)}`,
    };
    setInventory((prev) => [newItem, ...prev]);
    return newItem;
  }, []);

  const updateIngredient = useCallback((id, updates) => {
    setInventory((prev) => prev.map((item) => (item.id === id ? { ...item, ...updates } : item)));
  }, []);

  const adjustStock = useCallback((ingredientId, mode, amount, reason) => {
    const numericAmount = Number(amount);
    if (Number.isNaN(numericAmount)) return;

    setInventory((prev) =>
      prev.map((item) => {
        if (item.id !== ingredientId) return item;
        const previousStock = Number(item.currentStock);
        let newStock = previousStock;
        if (mode === 'add') newStock = previousStock + numericAmount;
        else if (mode === 'deduct') newStock = Math.max(0, previousStock - numericAmount);
        else if (mode === 'set') newStock = Math.max(0, numericAmount);

        const delta = Number((newStock - previousStock).toFixed(2));
        const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
        setStockHistory((hist) => [
          {
            id: `ADJ-${Date.now().toString().slice(-4)}`,
            ingredientId: item.id,
            ingredientName: item.name,
            change: delta,
            previousStock,
            newStock,
            unit: item.unit,
            reason: reason || 'Manual stock adjustment',
            updatedBy: 'Operations Admin',
            timestamp: nowStr,
          },
          ...hist,
        ]);

        return { ...item, currentStock: Number(newStock.toFixed(2)) };
      })
    );
  }, []);

  // Procurement actions
  const addSupplier = useCallback((supplierInput) => {
    const newSupplier = {
      ...supplierInput,
      id: `SUP-${Math.floor(10 + Math.random() * 89)}`,
      status: 'active',
    };
    setSuppliers((prev) => [newSupplier, ...prev]);
    return newSupplier;
  }, []);

  const createPurchaseRequest = useCallback((prInput) => {
    const newPr = {
      ...prInput,
      id: `PR-2026-${Math.floor(100 + Math.random() * 899)}`,
      requestedDate: new Date().toISOString().slice(0, 10),
      approvalStatus: 'pending_approval',
    };
    setPurchaseRequests((prev) => [newPr, ...prev]);
    return newPr;
  }, []);

  const updatePurchaseRequestApproval = useCallback((id, approvalStatus) => {
    setPurchaseRequests((prev) =>
      prev.map((pr) => (pr.id === id ? { ...pr, approvalStatus } : pr))
    );
  }, []);

  const receiveGoods = useCallback(
    (prId, receivedBy, syncInventory = true) => {
      const targetPr = purchaseRequests.find((pr) => pr.id === prId);
      if (!targetPr) return;

      setPurchaseRequests((prev) =>
        prev.map((pr) => (pr.id === prId ? { ...pr, approvalStatus: 'received' } : pr))
      );

      const itemsSummary = targetPr.items
        .map((it) => `${it.name} (${it.quantity} ${it.unit})`)
        .join(', ');

      setPurchaseHistory((prev) => [
        {
          id: `PO-2026-${Math.floor(100 + Math.random() * 899)}`,
          requestRef: targetPr.id,
          supplierName: targetPr.supplierName,
          itemsSummary,
          totalCost: targetPr.estimatedCost,
          receivedDate: new Date().toISOString().slice(0, 10),
          receivedBy: receivedBy || 'Kiran Kumar',
          status: 'received',
        },
        ...prev,
      ]);

      if (syncInventory) {
        targetPr.items.forEach((prItem) => {
          adjustStock(prItem.ingredientId, 'add', prItem.quantity, `Goods Received — ${targetPr.id}`);
        });
      }
    },
    [purchaseRequests, adjustStock]
  );

  // Staff & Tasks actions
  const addStaffMember = useCallback((staffInput) => {
    const newMember = {
      ...staffInput,
      id: `STF-${Math.floor(10 + Math.random() * 89)}`,
      status: 'active',
    };
    setStaff((prev) => [newMember, ...prev]);
    return newMember;
  }, []);

  const addTask = useCallback((taskInput) => {
    const newTask = {
      ...taskInput,
      id: `TSK-${Math.floor(410 + Math.random() * 580)}`,
      overdue: false,
    };
    setTasks((prev) => [newTask, ...prev]);
    return newTask;
  }, []);

  const updateTaskStatus = useCallback((id, status) => {
    setTasks((prev) =>
      prev.map((task) =>
        task.id === id
          ? { ...task, status, overdue: status === 'completed' ? false : task.overdue }
          : task
      )
    );
  }, []);

  // Settings actions
  const updateSettings = useCallback((section, data) => {
    setSettings((prev) => ({
      ...prev,
      [section]: { ...prev[section], ...data },
    }));
  }, []);

  const updateRolePermission = useCallback((roleName, permKey, value) => {
    setSettings((prev) => ({
      ...prev,
      rolesMatrix: prev.rolesMatrix.map((entry) =>
        entry.role === roleName
          ? { ...entry, permissions: { ...entry.permissions, [permKey]: value } }
          : entry
      ),
    }));
  }, []);

  // Derived operational notifications
  const notifications = useMemo(() => {
    const items = [];
    inventory
      .filter((i) => i.currentStock <= i.minimumStock)
      .forEach((i) => {
        const id = `low-${i.id}`;
        items.push({
          id,
          title: `Low stock: ${i.name} (${i.currentStock} ${i.unit})`,
          time: 'Inventory Alert',
          read: readNotificationIds.includes(id),
        });
      });

    purchaseRequests
      .filter((pr) => pr.approvalStatus === 'pending_approval')
      .forEach((pr) => {
        const id = `pr-${pr.id}`;
        items.push({
          id,
          title: `Approval needed: ${pr.id} (${pr.supplierName})`,
          time: 'Procurement',
          read: readNotificationIds.includes(id),
        });
      });

    tasks
      .filter((t) => t.overdue && t.status !== 'completed')
      .forEach((t) => {
        const id = `tsk-${t.id}`;
        items.push({
          id,
          title: `Overdue task: ${t.title}`,
          time: t.deadline,
          read: readNotificationIds.includes(id),
        });
      });

    return items;
  }, [inventory, purchaseRequests, tasks, readNotificationIds]);

  const markAllNotificationsRead = useCallback(() => {
    setReadNotificationIds(notifications.map((n) => n.id));
  }, [notifications]);

  const value = useMemo(
    () => ({
      orders,
      recipes,
      inventory,
      stockHistory,
      suppliers,
      purchaseRequests,
      purchaseHistory,
      staff,
      tasks,
      settings,
      notifications,
      markAllNotificationsRead,
      addOrder,
      updateOrder,
      updateOrderStatus,
      cancelOrder,
      addRecipe,
      updateRecipe,
      addIngredient,
      updateIngredient,
      adjustStock,
      addSupplier,
      createPurchaseRequest,
      updatePurchaseRequestApproval,
      receiveGoods,
      addStaffMember,
      addTask,
      updateTaskStatus,
      updateSettings,
      updateRolePermission,
    }),
    [
      orders,
      recipes,
      inventory,
      stockHistory,
      suppliers,
      purchaseRequests,
      purchaseHistory,
      staff,
      tasks,
      settings,
      notifications,
      markAllNotificationsRead,
      addOrder,
      updateOrder,
      updateOrderStatus,
      cancelOrder,
      addRecipe,
      updateRecipe,
      addIngredient,
      updateIngredient,
      adjustStock,
      addSupplier,
      createPurchaseRequest,
      updatePurchaseRequestApproval,
      receiveGoods,
      addStaffMember,
      addTask,
      updateTaskStatus,
      updateSettings,
      updateRolePermission,
    ]
  );

  return <CateringDataContext.Provider value={value}>{children}</CateringDataContext.Provider>;
}
