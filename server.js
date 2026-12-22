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

if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment variables.');
  process.exit(1);
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST', 'PATCH', 'DELETE'] },
});

app.use(cors());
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

// Customer Phone Login / Profile Upsert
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
    const dishes = await Dish.find().sort({ createdAt: -1 }).lean();
    io.emit('dishes:updated', dishes);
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
    const dishes = await Dish.find().sort({ createdAt: -1 }).lean();
    io.emit('dishes:updated', dishes);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Orders
app.post('/api/orders', async (req, res) => {
  try {
    const order = await Order.create({
      ...req.body,
      id: req.body.id || `OISH-${Math.floor(1000 + Math.random() * 9000)}`,
      status: 'pending',
    });
    const orders = await Order.find().sort({ createdAt: -1 }).limit(100).lean();
    io.emit('orders:updated', orders);
    res.status(201).json(order);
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
        title: `App Order #${updated.id} (${updated.customerName})`,
        channel: 'App',
        ordersCount: 1,
        amount: updated.total,
      });
      for (const item of updated.items) {
        await Dish.updateOne({ id: item.dishId }, { $inc: { soldToday: item.qty } });
      }
      const [earnings, dishes] = await Promise.all([
        Earning.find().sort({ createdAt: -1 }).limit(100).lean(),
        Dish.find().sort({ createdAt: -1 }).lean(),
      ]);
      io.emit('earnings:updated', earnings);
      io.emit('dishes:updated', dishes);
    }

    const orders = await Order.find().sort({ createdAt: -1 }).limit(100).lean();
    io.emit('orders:updated', orders);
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
