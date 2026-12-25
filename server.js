import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import cors from 'cors';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import {
  Customer,
  Dish,
  Earning,
  Expense,
  Inventory,
  KitchenSettings,
  Order,
  PrepTask,
} from './models/Schemas.js';
import { seedIfEmpty } from './seed.js';

const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI;
const KITCHEN_TIMEZONE = process.env.KITCHEN_TIMEZONE || 'Asia/Kolkata';
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  : '*';

if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment variables.');
  process.exit(1);
}

function sanitizeDishForPublic(dish) {
  return {
    id: dish.id,
    name: dish.name,
    category: dish.category,
    description: dish.description || '',
    image: dish.image || '',
    sellingPrice: dish.sellingPrice,
    prepTimeMins: dish.prepTimeMins ?? 15,
    dietType: dish.dietType || 'veg',
    inStock: Boolean(dish.inStock),
  };
}

function sanitizeOrderForPublic(order) {
  return {
    id: order.id,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    deliveryAddress: order.deliveryAddress,
    fulfillment: order.fulfillment,
    paymentMethod: order.paymentMethod,
    items: order.items,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    status: order.status,
    estimatedDeliveryMins: order.estimatedDeliveryMins,
    declineReason: order.declineReason,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function parseMinutes(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

function computeIsKitchenOpen(settings) {
  if (!settings) return true;
  if (!settings.manualKitchenOpen) return false;
  const hours = settings.operatingHours;
  if (!hours || !hours.autoSchedule) return true;

  const openMins = parseMinutes(hours.openTime);
  const closeMins = parseMinutes(hours.closeTime);
  if (openMins === null || closeMins === null) return true;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: KITCHEN_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  const nowMins = hour * 60 + minute;

  if (openMins === closeMins) return true;
  if (openMins < closeMins) {
    return nowMins >= openMins && nowMins < closeMins;
  }
  // Overnight window (e.g. 17:00 -> 02:00)
  return nowMins >= openMins || nowMins < closeMins;
}

function formatPublicSettings(settings) {
  const safe = settings || {
    manualKitchenOpen: true,
    operatingHours: { openTime: '17:00', closeTime: '02:00', autoSchedule: true },
    serviceCities: [],
  };
  return {
    manualKitchenOpen: Boolean(safe.manualKitchenOpen),
    operatingHours: safe.operatingHours,
    serviceCities: (safe.serviceCities || []).filter((c) => c.active !== false),
    isOpenNow: computeIsKitchenOpen(safe),
    timezone: KITCHEN_TIMEZONE,
  };
}

async function emitDishesUpdated() {
  const dishes = await Dish.find().sort({ createdAt: -1 }).lean();
  io.emit('dishes:updated', dishes);
  io.emit('menu:updated', dishes.filter((d) => d.isVisible).map(sanitizeDishForPublic));
  return dishes;
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: ALLOWED_ORIGINS, methods: ['GET', 'POST', 'PATCH', 'DELETE'] },
});

io.on('connection', (socket) => {
  socket.on('join:order', (orderId) => {
    if (typeof orderId === 'string' && orderId.trim()) {
      socket.join(`order:${orderId.trim()}`);
    }
  });
  socket.on('leave:order', (orderId) => {
    if (typeof orderId === 'string' && orderId.trim()) {
      socket.leave(`order:${orderId.trim()}`);
    }
  });
});

app.use(cors({ origin: ALLOWED_ORIGINS }));
app.use(express.json({ limit: '10mb' }));

// Health check for Render
app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'oishii-cloudbox-api' });
});

// Single bootstrap endpoint for fast mobile startup
app.get('/api/bootstrap', async (_req, res) => {
  try {
    const [dishes, orders, settings, earnings, expenses, inventory, tasks] =
      await Promise.all([
        Dish.find().sort({ createdAt: -1 }).lean(),
        Order.find().sort({ createdAt: -1 }).limit(100).lean(),
        KitchenSettings.findOne({ key: 'default' }).lean(),
        Earning.find().sort({ createdAt: -1 }).limit(100).lean(),
        Expense.find().sort({ createdAt: -1 }).limit(100).lean(),
        Inventory.find().lean(),
        PrepTask.find().lean(),
      ]);
    res.json({ dishes, orders, settings, earnings, expenses, inventory, tasks });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Public menu & kitchen status endpoint for the customer website
app.get('/api/menu', async (_req, res) => {
  try {
    const [dishes, settings] = await Promise.all([
      Dish.find({ isVisible: true }).sort({ createdAt: -1 }).lean(),
      KitchenSettings.findOne({ key: 'default' }).lean(),
    ]);
    res.json({
      dishes: dishes.map(sanitizeDishForPublic),
      settings: formatPublicSettings(settings),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Customer Phone Login / Profile Upsert
app.get('/api/customers/:phone', async (req, res) => {
  try {
    const customer = await Customer.findOne({ phone: req.params.phone }).lean();
    if (!customer) return res.status(404).json({ error: 'Customer not found' });
    res.json(customer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/customers/login', async (req, res) => {
  try {
    const { phone, name, address, landmark, coords, distanceKm } = req.body;
    if (!phone || !name || !address) {
      return res.status(400).json({ error: 'phone, name, and address are required' });
    }
    const customer = await Customer.findOneAndUpdate(
      { phone },
      { phone, name, address, landmark, coords, distanceKm },
      { upsert: true, new: true }
    ).lean();
    res.json(customer);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Dishes CRUD
app.post('/api/dishes', async (req, res) => {
  try {
    const dish = await Dish.create({
      ...req.body,
      id: req.body.id || `dish-${Date.now()}`,
    });
    await emitDishesUpdated();
    res.status(201).json(dish);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/dishes/:id', async (req, res) => {
  try {
    const updated = await Dish.findOneAndUpdate(
      { id: req.params.id },
      { $set: req.body },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Dish not found' });
    await emitDishesUpdated();
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Public order tracking & customer history
app.get('/api/orders/track/:id', async (req, res) => {
  try {
    const order = await Order.findOne({ id: req.params.id }).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    res.json(sanitizeOrderForPublic(order));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/orders/customer/:phone', async (req, res) => {
  try {
    const orders = await Order.find({ customerPhone: req.params.phone })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json(orders.map(sanitizeOrderForPublic));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Orders
app.post('/api/orders', async (req, res) => {
  try {
    const {
      customerName,
      customerPhone,
      deliveryAddress,
      customerCoords,
      distanceKm,
      fulfillment = 'delivery',
      items,
      deliveryFee: requestedDeliveryFee = 0,
      paymentMethod = 'COD',
    } = req.body;

    if (!customerName?.trim() || !customerPhone?.trim() || !deliveryAddress?.trim()) {
      return res
        .status(400)
        .json({ error: 'Name, phone number, and address are required.' });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Order must contain at least one item.' });
    }

    const settings = await KitchenSettings.findOne({ key: 'default' }).lean();
    if (!computeIsKitchenOpen(settings)) {
      return res.status(400).json({
        error: 'Kitchen is currently closed. Please order during operating hours.',
      });
    }

    // Recompute prices server-side from Dish collection
    const dishIds = [...new Set(items.map((i) => i.dishId).filter(Boolean))];
    const dbDishes = await Dish.find({ id: { $in: dishIds } }).lean();
    const dishMap = new Map(dbDishes.map((d) => [d.id, d]));

    const normalizedItems = [];
    let subtotal = 0;
    for (const item of items) {
      const qty = Math.max(1, Math.floor(Number(item.qty) || 0));
      const dbDish = dishMap.get(item.dishId);
      if (!dbDish || !dbDish.isVisible) {
        return res
          .status(400)
          .json({ error: `Item "${item.name || item.dishId}" is no longer available.` });
      }
      if (!dbDish.inStock) {
        return res
          .status(400)
          .json({ error: `"${dbDish.name}" is currently out of stock.` });
      }
      const unitPrice = Number(dbDish.sellingPrice);
      subtotal += unitPrice * qty;
      normalizedItems.push({
        dishId: dbDish.id,
        name: dbDish.name,
        qty,
        unitPrice,
        ...(item.notes?.trim() ? { notes: item.notes.trim() } : {}),
      });
    }

    const deliveryFee =
      fulfillment === 'pickup' ? 0 : Math.max(0, Number(requestedDeliveryFee) || 0);
    const total = subtotal + deliveryFee;

    const order = await Order.create({
      id: req.body.id || `OISH-${Math.floor(1000 + Math.random() * 9000)}`,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      deliveryAddress: deliveryAddress.trim(),
      ...(customerCoords ? { customerCoords } : {}),
      ...(distanceKm !== undefined ? { distanceKm } : {}),
      fulfillment: fulfillment === 'pickup' ? 'pickup' : 'delivery',
      paymentMethod: ['UPI', 'Card', 'COD'].includes(paymentMethod) ? paymentMethod : 'COD',
      items: normalizedItems,
      subtotal,
      deliveryFee,
      total,
      status: 'pending',
    });

    const orders = await Order.find().sort({ createdAt: -1 }).limit(100).lean();
    io.emit('orders:updated', orders);
    io.to(`order:${order.id}`).emit('order:updated', sanitizeOrderForPublic(order));
    res.status(201).json(sanitizeOrderForPublic(order));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/orders/:id', async (req, res) => {
  try {
    const prev = await Order.findOne({ id: req.params.id }).lean();
    if (!prev) return res.status(404).json({ error: 'Order not found' });

    const updated = await Order.findOneAndUpdate(
      { id: req.params.id },
      { $set: req.body },
      { new: true }
    ).lean();

    // Auto-log Earning and increment soldToday when order transitions to delivered
    if (req.body.status === 'delivered' && prev.status !== 'delivered') {
      await Earning.create({
        id: `earn-${Date.now()}`,
        date: new Date().toISOString().slice(0, 10),
        title: `Order #${updated.id} (${updated.customerName})`,
        channel: 'App',
        ordersCount: 1,
        amount: updated.total,
      });
      for (const item of updated.items) {
        await Dish.updateOne({ id: item.dishId }, { $inc: { soldToday: item.qty } });
      }
      const [earnings] = await Promise.all([
        Earning.find().sort({ createdAt: -1 }).limit(100).lean(),
        emitDishesUpdated(),
      ]);
      io.emit('earnings:updated', earnings);
    }

    const orders = await Order.find().sort({ createdAt: -1 }).limit(100).lean();
    io.emit('orders:updated', orders);
    io.to(`order:${updated.id}`).emit('order:updated', sanitizeOrderForPublic(updated));
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Earnings & Expenses
app.post('/api/earnings', async (req, res) => {
  try {
    const doc = await Earning.create({ ...req.body, id: `earn-${Date.now()}` });
    const earnings = await Earning.find().sort({ createdAt: -1 }).limit(100).lean();
    io.emit('earnings:updated', earnings);
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/earnings/:id', async (req, res) => {
  await Earning.deleteOne({ id: req.params.id });
  const earnings = await Earning.find().sort({ createdAt: -1 }).limit(100).lean();
  io.emit('earnings:updated', earnings);
  res.json({ ok: true });
});

app.post('/api/expenses', async (req, res) => {
  try {
    const doc = await Expense.create({ ...req.body, id: `exp-${Date.now()}` });
    const expenses = await Expense.find().sort({ createdAt: -1 }).limit(100).lean();
    io.emit('expenses:updated', expenses);
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/expenses/:id', async (req, res) => {
  await Expense.deleteOne({ id: req.params.id });
  const expenses = await Expense.find().sort({ createdAt: -1 }).limit(100).lean();
  io.emit('expenses:updated', expenses);
  res.json({ ok: true });
});

// Inventory & Prep Tasks
app.post('/api/inventory', async (req, res) => {
  const doc = await Inventory.create({ ...req.body, id: `inv-${Date.now()}` });
  res.status(201).json(doc);
});

app.patch('/api/inventory/:id', async (req, res) => {
  const updated = await Inventory.findOneAndUpdate(
    { id: req.params.id },
    { $set: req.body },
    { new: true }
  ).lean();
  res.json(updated);
});

app.post('/api/tasks', async (req, res) => {
  const doc = await PrepTask.create({ ...req.body, id: `task-${Date.now()}` });
  res.status(201).json(doc);
});

app.patch('/api/tasks/:id', async (req, res) => {
  const updated = await PrepTask.findOneAndUpdate(
    { id: req.params.id },
    { $set: req.body },
    { new: true }
  ).lean();
  res.json(updated);
});

// Kitchen Settings (Open/Closed, Operating Hours, Service Cities)
app.patch('/api/settings', async (req, res) => {
  try {
    const settings = await KitchenSettings.findOneAndUpdate(
      { key: 'default' },
      { $set: req.body },
      { new: true, upsert: true }
    ).lean();
    io.emit('settings:updated', settings);
    io.emit('settings:public:updated', formatPublicSettings(settings));
    res.json(settings);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

async function start() {
  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB');
  await seedIfEmpty();
  server.listen(PORT, () => {
    console.log(`Oishii Cloud Box API running on port ${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
