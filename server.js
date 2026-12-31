import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import cors from 'cors';
import mongoose from 'mongoose';
import * as webPush from 'web-push';
import { Server } from 'socket.io';
import {
  Customer,
  Dish,
  Earning,
  Expense,
  Inventory,
  KitchenSettings,
  LoanParty,
  LoanTransaction,
  Order,
  OtpCode,
  PrepTask,
  PushSubscription,
} from './models/Schemas.js';
import { seedIfEmpty } from './seed.js';

const PORT = process.env.PORT || 5000;
const MONGODB_URI = process.env.MONGODB_URI;
const KITCHEN_TIMEZONE = process.env.KITCHEN_TIMEZONE || 'Asia/Kolkata';
const AUTH_SECRET =
  process.env.AUTH_SECRET ||
  crypto.createHash('sha256').update(MONGODB_URI || 'oishii-dev').digest('hex');
const OWNER_EMAILS = (process.env.OWNER_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);
const VAPID_PUBLIC_KEY = (process.env.VAPID_PUBLIC_KEY || '').trim();
const VAPID_PRIVATE_KEY = (process.env.VAPID_PRIVATE_KEY || '').trim();
const VAPID_SUBJECT = (process.env.VAPID_SUBJECT || 'mailto:admin@oishiicloudbox.com').trim();
const PUSH_CONFIGURED = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);

if (PUSH_CONFIGURED) {
  try {
    webPush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  } catch (err) {
    console.error('Failed to configure Web Push VAPID details:', err?.message || err);
  }
}

async function sendPushToOwners(payload) {
  if (!PUSH_CONFIGURED) return { sent: 0, failed: 0, skipped: true };
  const subs = await PushSubscription.find().lean();
  if (!subs.length) return { sent: 0, failed: 0 };

  const body = JSON.stringify(payload);
  let sent = 0;
  let failed = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webPush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
          },
          body
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const status = err?.statusCode;
        if (status === 404 || status === 410) {
          await PushSubscription.deleteOne({ _id: sub._id }).catch(() => {});
        }
      }
    })
  );

  return { sent, failed };
}

function buildOrderPushPayload(order) {
  const itemSummary = (order.items || [])
    .map((i) => `${i.qty}x ${i.name}`)
    .join(', ');
  return {
    title: `New Order #${order.id} · ₹${order.total}`,
    body: `${order.customerName || 'Customer'}${itemSummary ? ` — ${itemSummary}` : ''}`,
    orderId: order.id,
    tag: `order-${order.id}`,
    url: '/',
  };
}
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RESEND_MS = 30 * 1000; // 30 seconds
const OTP_MAX_ATTEMPTS = 5;
const rawOrigins = (process.env.ALLOWED_ORIGINS || '').trim();
const parsedOrigins = rawOrigins
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const ALLOWED_ORIGINS =
  !rawOrigins || parsedOrigins.includes('*') ? '*' : parsedOrigins;

if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment variables.');
  process.exit(1);
}

function normalizePhone(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const stripped = raw.replace(/[\s\-()]/g, '');
  if (/^\d{10}$/.test(stripped)) return `+91${stripped}`;
  if (/^91\d{10}$/.test(stripped)) return `+${stripped}`;
  if (/^\+\d{10,15}$/.test(stripped)) return stripped;
  return '';
}

function phoneVariants(normalized) {
  const variants = new Set([normalized]);
  if (normalized.startsWith('+91') && normalized.length === 13) {
    variants.add(normalized.slice(3));
    variants.add(normalized.slice(1));
  }
  return [...variants];
}

function hashOtp(phone, code) {
  return crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(`${phone}:${code}`)
    .digest('hex');
}

function createSessionToken(identity) {
  const normalized =
    typeof identity === 'string'
      ? { phone: identity, sub: identity }
      : {
          sub: String(identity.customerId || identity.phone || identity.email || ''),
          customerId: identity.customerId ? String(identity.customerId) : undefined,
          phone: identity.phone || undefined,
          email: identity.email || undefined,
          role: identity.role || undefined,
          name: identity.name || undefined,
          avatar: identity.avatar || undefined,
        };
  const payload = Buffer.from(
    JSON.stringify({ ...normalized, exp: Date.now() + SESSION_TTL_MS })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', AUTH_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof data?.exp !== 'number' || data.exp < Date.now()) {
      return null;
    }
    if (!data.sub && !data.phone && !data.customerId && !data.email) {
      return null;
    }
    return {
      sub: data.sub || data.customerId || data.phone || data.email,
      customerId: data.customerId || null,
      phone: data.phone || null,
      email: data.email || null,
      role: data.role || null,
      name: data.name || null,
      avatar: data.avatar || null,
    };
  } catch {
    return null;
  }
}

function getBearerToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return '';
}

function requireAuth(req, res, next) {
  const session = verifySessionPayload(getBearerToken(req));
  if (!session) {
    return res.status(401).json({ error: 'Please sign in to continue.' });
  }
  req.auth = session;
  req.authPhone = session.phone;
  next();
}

function requireOwner(req, res, next) {
  const session = verifySessionPayload(getBearerToken(req));
  if (!session || session.role !== 'owner') {
    return res.status(401).json({ error: 'Owner sign-in required.' });
  }
  if (
    OWNER_EMAILS.length > 0 &&
    (!session.email || !OWNER_EMAILS.includes(session.email.toLowerCase()))
  ) {
    return res.status(403).json({ error: 'This account is not authorized as an owner.' });
  }
  req.owner = session;
  next();
}

async function findAuthenticatedCustomer(auth, lean = false) {
  if (!auth) return null;
  let query = null;
  if (auth.customerId && mongoose.Types.ObjectId.isValid(auth.customerId)) {
    query = Customer.findById(auth.customerId);
  } else if (auth.email) {
    query = Customer.findOne({ email: auth.email.toLowerCase() });
  } else if (auth.phone) {
    query = Customer.findOne({ phone: { $in: phoneVariants(auth.phone) } });
  }
  if (!query) return null;
  return lean ? query.lean() : query;
}

function syncLegacyAddressFields(customer) {
  const addresses = Array.isArray(customer.addresses) ? customer.addresses : [];
  const primary = addresses.find((a) => a.isDefault) || addresses[0];
  if (primary) {
    customer.address = primary.address;
    customer.landmark = primary.landmark || '';
  }
}

function sanitizeCustomer(doc) {
  if (!doc) return null;
  const addresses = Array.isArray(doc.addresses) ? doc.addresses : [];
  return {
    id: doc._id ? String(doc._id) : undefined,
    phone: doc.phone || '',
    email: doc.email || '',
    avatar: doc.avatar || '',
    deliveryPhone: doc.deliveryPhone || doc.phone || '',
    name: doc.name || '',
    address: doc.address || '',
    landmark: doc.landmark || '',
    addresses,
    verified: Boolean(doc.verified),
    lastLoginAt: doc.lastLoginAt,
  };
}

async function sendSmsOtp(phone, code) {
  const provider = (process.env.SMS_PROVIDER || '').trim().toLowerCase();
  const message = `Your Oishii Cloud Box verification code is ${code}. Valid for 5 minutes.`;

  if (provider === 'twilio') {
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const token = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_FROM_NUMBER;
    if (!sid || !token || !from) {
      throw new Error('Twilio SMS credentials are missing in server environment.');
    }
    const auth = Buffer.from(`${sid}:${token}`).toString('base64');
    const body = new URLSearchParams({ To: phone, From: from, Body: message });
    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      }
    );
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Twilio SMS failed: ${errText}`);
    }
    return { sent: true, devMode: false };
  }

  if (provider === 'msg91') {
    const authKey = process.env.MSG91_AUTH_KEY;
    const templateId = process.env.MSG91_TEMPLATE_ID;
    if (!authKey || !templateId) {
      throw new Error('MSG91 SMS credentials are missing in server environment.');
    }
    const mobile = phone.replace(/^\+/, '');
    const resp = await fetch('https://control.msg91.com/api/v5/otp', {
      method: 'POST',
      headers: {
        authkey: authKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        template_id: templateId,
        mobile,
        otp: code,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`MSG91 SMS failed: ${errText}`);
    }
    return { sent: true, devMode: false };
  }

  if (provider === 'fast2sms') {
    const apiKey = process.env.FAST2SMS_API_KEY;
    if (!apiKey) {
      throw new Error('Fast2SMS API key is missing in server environment.');
    }
    const digits10 = phone.replace(/^\+91/, '');
    const resp = await fetch('https://www.fast2sms.com/dev/bulkV2', {
      method: 'POST',
      headers: {
        authorization: apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        route: 'otp',
        variables_values: code,
        numbers: digits10,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Fast2SMS failed: ${errText}`);
    }
    return { sent: true, devMode: false };
  }

  if (process.env.ALLOW_DEV_OTP === 'true') {
    console.log(`[DEV OTP] Verification code for ${phone}: ${code}`);
    return { sent: true, devMode: true };
  }

  const err = new Error(
    'SMS OTP service is not configured on the server. Set SMS_PROVIDER (twilio, msg91, or fast2sms) and provider credentials in .env.'
  );
  err.statusCode = 503;
  throw err;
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

function computeDistanceKm(a, b) {
  if (
    !a ||
    !b ||
    typeof a.lat !== 'number' ||
    typeof a.lng !== 'number' ||
    typeof b.lat !== 'number' ||
    typeof b.lng !== 'number'
  ) {
    return null;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return Number((2 * R * Math.asin(Math.sqrt(h))).toFixed(2));
}

function sanitizeOrderForPublic(order) {
  return {
    id: order.id,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    deliveryAddress: order.deliveryAddress,
    distanceKm: order.distanceKm,
    fulfillment: order.fulfillment,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus || (order.paymentMethod === 'UPI' ? 'awaiting_verification' : 'cod'),
    upiRef: order.upiRef || '',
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
    deliveryRatePerKm: 10,
    minDeliveryFee: 0,
    upiId: '',
    upiName: 'Oishii Cloud Box',
  };
  return {
    manualKitchenOpen: Boolean(safe.manualKitchenOpen),
    operatingHours: safe.operatingHours,
    serviceCities: (safe.serviceCities || []).filter((c) => c.active !== false),
    deliveryRatePerKm: Math.max(0, Number(safe.deliveryRatePerKm ?? 10) || 0),
    minDeliveryFee: Math.max(0, Number(safe.minDeliveryFee ?? 0) || 0),
    upiId: String(safe.upiId || '').trim(),
    upiName: String(safe.upiName || 'Oishii Cloud Box').trim(),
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
  socket.on('join:customer', (token) => {
    const session = verifySessionPayload(token);
    if (!session) return;
    if (session.customerId) socket.join(`customer:id:${session.customerId}`);
    if (session.phone) socket.join(`customer:${session.phone}`);
  });
  socket.on('leave:customer', (token) => {
    const session = verifySessionPayload(token);
    if (!session) return;
    if (session.customerId) socket.leave(`customer:id:${session.customerId}`);
    if (session.phone) socket.leave(`customer:${session.phone}`);
  });
});

function emitOrderRooms(order) {
  const pub = sanitizeOrderForPublic(order);
  io.to(`order:${order.id}`).emit('order:updated', pub);
  if (order.accountId) {
    io.to(`customer:id:${order.accountId}`).emit('customer:order:updated', pub);
  }
  const targets = new Set();
  if (order.accountPhone) targets.add(normalizePhone(order.accountPhone) || order.accountPhone);
  if (order.customerPhone) targets.add(normalizePhone(order.customerPhone) || order.customerPhone);
  for (const phone of targets) {
    io.to(`customer:${phone}`).emit('customer:order:updated', pub);
  }
}

app.use(cors({ origin: ALLOWED_ORIGINS }));
app.use(express.json({ limit: '10mb' }));

// Health check for Render & external uptime monitors
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'oishii-cloudbox-api',
    db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    uptimeSec: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Single bootstrap endpoint for fast owner startup
app.get('/api/bootstrap', requireOwner, async (_req, res) => {
  try {
    const [
      dishes,
      orders,
      settings,
      earnings,
      expenses,
      inventory,
      tasks,
      loanParties,
      loanTransactions,
    ] = await Promise.all([
      Dish.find().sort({ createdAt: -1 }).lean(),
      Order.find().sort({ createdAt: -1 }).limit(100).lean(),
      KitchenSettings.findOne({ key: 'default' }).lean(),
      Earning.find().sort({ createdAt: -1 }).limit(200).lean(),
      Expense.find().sort({ createdAt: -1 }).limit(200).lean(),
      Inventory.find().lean(),
      PrepTask.find().lean(),
      LoanParty.find().sort({ createdAt: -1 }).lean(),
      LoanTransaction.find().sort({ createdAt: -1 }).limit(500).lean(),
    ]);
    res.json({
      dishes,
      orders,
      settings,
      earnings,
      expenses,
      inventory,
      tasks,
      loanParties,
      loanTransactions,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------- Owner Google Sign-In & Web Push ----------------
app.post('/api/owner/auth/google', async (req, res) => {
  try {
    const credential = String(req.body?.credential || '').trim();
    if (!credential) {
      return res.status(400).json({ error: 'Missing Google sign-in credential.' });
    }

    const verifyResp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    );
    const info = await verifyResp.json().catch(() => ({}));
    if (!verifyResp.ok || !info?.sub || !info?.email) {
      return res.status(401).json({ error: 'Invalid or expired Google sign-in token.' });
    }

    const expectedClientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
    if (expectedClientId && info.aud !== expectedClientId) {
      return res.status(401).json({ error: 'Google token audience mismatch.' });
    }
    if (info.email_verified !== 'true' && info.email_verified !== true) {
      return res.status(401).json({ error: 'Google email is not verified.' });
    }

    const email = String(info.email).toLowerCase();
    if (OWNER_EMAILS.length === 0) {
      return res.status(403).json({
        error: 'OWNER_EMAILS is not configured on the server. Add your Google email to OWNER_EMAILS in backend env.',
      });
    }
    if (!OWNER_EMAILS.includes(email)) {
      return res.status(403).json({
        error: `${email} is not authorized to access Oishii Owner.`,
      });
    }

    const owner = {
      email,
      name: info.name || email.split('@')[0],
      avatar: info.picture || '',
    };

    const token = createSessionToken({
      sub: `owner:${email}`,
      email,
      role: 'owner',
      name: owner.name,
      avatar: owner.avatar,
    });

    res.json({ token, owner, pushConfigured: PUSH_CONFIGURED });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Owner Google sign-in failed.' });
  }
});

app.get('/api/owner/me', requireOwner, (req, res) => {
  res.json({
    owner: {
      email: req.owner.email,
      name: req.owner.name || req.owner.email?.split('@')[0] || 'Owner',
      avatar: req.owner.avatar || '',
    },
    pushConfigured: PUSH_CONFIGURED,
  });
});

app.get('/api/owner/push/public-key', requireOwner, (_req, res) => {
  res.json({
    publicKey: VAPID_PUBLIC_KEY,
    configured: PUSH_CONFIGURED,
  });
});

app.post('/api/owner/push/subscribe', requireOwner, async (req, res) => {
  try {
    const sub = req.body?.subscription || req.body;
    const endpoint = String(sub?.endpoint || '').trim();
    const p256dh = String(sub?.keys?.p256dh || '').trim();
    const auth = String(sub?.keys?.auth || '').trim();
    if (!endpoint || !p256dh || !auth) {
      return res.status(400).json({ error: 'Invalid push subscription object.' });
    }
    await PushSubscription.findOneAndUpdate(
      { endpoint },
      {
        endpoint,
        keys: { p256dh, auth },
        ownerEmail: (req.owner?.email || '').toLowerCase(),
        userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
      },
      { upsert: true, new: true }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/owner/push/unsubscribe', requireOwner, async (req, res) => {
  try {
    const endpoint = String(req.body?.endpoint || '').trim();
    if (endpoint) {
      await PushSubscription.deleteOne({ endpoint });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/owner/push/test', requireOwner, async (_req, res) => {
  try {
    if (!PUSH_CONFIGURED) {
      return res.status(400).json({
        error: 'Web Push VAPID keys are not configured on the server yet.',
      });
    }
    const result = await sendPushToOwners({
      title: 'Oishii Owner · Test Alert',
      body: 'Background order notifications are working!',
      tag: 'oishii-test',
      url: '/',
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---------------- Google Sign-In (100% Free) ----------------
app.post('/api/auth/google', async (req, res) => {
  try {
    const credential = String(req.body?.credential || '').trim();
    if (!credential) {
      return res.status(400).json({ error: 'Missing Google sign-in credential.' });
    }

    const verifyResp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    );
    const info = await verifyResp.json().catch(() => ({}));
    if (!verifyResp.ok || !info?.sub || !info?.email) {
      return res.status(401).json({ error: 'Invalid or expired Google sign-in token.' });
    }

    const expectedClientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
    if (expectedClientId && info.aud !== expectedClientId) {
      return res.status(401).json({ error: 'Google token audience mismatch.' });
    }
    if (info.email_verified !== 'true' && info.email_verified !== true) {
      return res.status(401).json({ error: 'Google email is not verified.' });
    }

    const email = String(info.email).toLowerCase();
    let customer = await Customer.findOne({
      $or: [{ googleSub: info.sub }, { email }],
    });

    if (!customer) {
      customer = new Customer({
        googleSub: info.sub,
        email,
        name: info.name || email.split('@')[0],
        avatar: info.picture || '',
        deliveryPhone: '',
        address: '',
        landmark: '',
        addresses: [],
        verified: true,
        lastLoginAt: new Date(),
      });
    } else {
      customer.googleSub = info.sub;
      customer.email = email;
      if (!customer.name?.trim() && info.name) customer.name = info.name;
      if (info.picture) customer.avatar = info.picture;
      customer.verified = true;
      customer.lastLoginAt = new Date();
    }

    await customer.save();
    const needsProfile =
      !customer.name?.trim() || !(customer.deliveryPhone || customer.phone)?.trim();

    const token = createSessionToken({
      customerId: customer._id,
      email: customer.email,
      phone: customer.phone || customer.deliveryPhone || undefined,
    });

    res.json({
      token,
      customer: sanitizeCustomer(customer.toObject()),
      isNewUser: needsProfile,
    });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Google sign-in failed.' });
  }
});

// ---------------- Phone SMS OTP Auth & Account ----------------
app.post('/api/auth/request-otp', async (req, res) => {
  try {
    const phone = normalizePhone(req.body?.phone);
    if (!phone) {
      return res
        .status(400)
        .json({ error: 'Please enter a valid 10-digit mobile number (or E.164 format).' });
    }

    const existing = await OtpCode.findOne({ phone }).lean();
    if (existing && existing.resendAfter && new Date(existing.resendAfter).getTime() > Date.now()) {
      const waitSecs = Math.ceil(
        (new Date(existing.resendAfter).getTime() - Date.now()) / 1000
      );
      return res
        .status(429)
        .json({ error: `Please wait ${waitSecs}s before requesting another OTP.` });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const delivery = await sendSmsOtp(phone, code);

    await OtpCode.findOneAndUpdate(
      { phone },
      {
        phone,
        codeHash: hashOtp(phone, code),
        attempts: 0,
        resendAfter: new Date(Date.now() + OTP_RESEND_MS),
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
      { upsert: true, new: true }
    );

    res.json({
      ok: true,
      phone,
      resendInSeconds: Math.round(OTP_RESEND_MS / 1000),
      devMode: delivery.devMode,
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.post('/api/auth/verify-otp', async (req, res) => {
  try {
    const phone = normalizePhone(req.body?.phone);
    const code = String(req.body?.code || '').trim();
    if (!phone || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: 'Enter a valid phone number and 6-digit OTP.' });
    }

    const record = await OtpCode.findOne({ phone });
    if (!record || new Date(record.expiresAt).getTime() < Date.now()) {
      return res.status(400).json({ error: 'OTP expired. Please request a new code.' });
    }
    if (record.attempts >= OTP_MAX_ATTEMPTS) {
      await OtpCode.deleteOne({ phone });
      return res
        .status(429)
        .json({ error: 'Too many invalid attempts. Please request a new OTP.' });
    }

    const candidateHash = Buffer.from(hashOtp(phone, code));
    const storedHash = Buffer.from(record.codeHash);
    const match =
      candidateHash.length === storedHash.length &&
      crypto.timingSafeEqual(candidateHash, storedHash);

    if (!match) {
      record.attempts += 1;
      await record.save();
      const remaining = OTP_MAX_ATTEMPTS - record.attempts;
      return res.status(400).json({
        error:
          remaining > 0
            ? `Incorrect OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`
            : 'Incorrect OTP. Please request a new code.',
      });
    }

    await OtpCode.deleteOne({ phone });

    // Find existing customer by normalized or legacy 10-digit phone
    const variants = phoneVariants(phone);
    let customer = await Customer.findOne({ phone: { $in: variants } });
    const isNewUser = !customer || !customer.name?.trim();

    if (!customer) {
      customer = new Customer({
        phone,
        deliveryPhone: phone,
        name: '',
        address: '',
        landmark: '',
        addresses: [],
        verified: true,
        lastLoginAt: new Date(),
      });
    } else {
      customer.verified = true;
      customer.lastLoginAt = new Date();
      if (!customer.deliveryPhone) customer.deliveryPhone = phone;
      if (
        (!customer.addresses || customer.addresses.length === 0) &&
        customer.address?.trim()
      ) {
        customer.addresses = [
          {
            id: `addr-${Date.now()}`,
            label: 'Home',
            address: customer.address.trim(),
            landmark: customer.landmark || '',
            deliveryPhone: customer.deliveryPhone || customer.phone,
            isDefault: true,
          },
        ];
      }
    }

    await customer.save();
    const token = createSessionToken(customer.phone);
    res.json({
      token,
      customer: sanitizeCustomer(customer.toObject()),
      isNewUser,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/me', requireAuth, async (req, res) => {
  try {
    const customer = await findAuthenticatedCustomer(req.auth, true);
    if (!customer) return res.status(404).json({ error: 'Account not found.' });
    res.json({ customer: sanitizeCustomer(customer) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/me', requireAuth, async (req, res) => {
  try {
    const customer = await findAuthenticatedCustomer(req.auth, false);
    if (!customer) return res.status(404).json({ error: 'Account not found.' });

    if (typeof req.body.name === 'string') {
      const cleanName = req.body.name.trim();
      if (!cleanName) return res.status(400).json({ error: 'Name cannot be empty.' });
      customer.name = cleanName;
    }
    if (typeof req.body.deliveryPhone === 'string') {
      const cleanDelivery = req.body.deliveryPhone.trim()
        ? normalizePhone(req.body.deliveryPhone)
        : '';
      if (!cleanDelivery) {
        return res.status(400).json({ error: 'Enter a valid 10-digit delivery phone number.' });
      }
      customer.deliveryPhone = cleanDelivery;
    }

    await customer.save();
    res.json({ customer: sanitizeCustomer(customer.toObject()) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/me/addresses', requireAuth, async (req, res) => {
  try {
    const customer = await findAuthenticatedCustomer(req.auth, false);
    if (!customer) return res.status(404).json({ error: 'Account not found.' });

    const address = String(req.body.address || '').trim();
    if (!address) return res.status(400).json({ error: 'Address is required.' });

    const deliveryPhoneRaw = String(req.body.deliveryPhone || '').trim();
    const deliveryPhone = deliveryPhoneRaw
      ? normalizePhone(deliveryPhoneRaw)
      : customer.deliveryPhone || customer.phone || '';
    if (deliveryPhoneRaw && !deliveryPhone) {
      return res.status(400).json({ error: 'Enter a valid delivery phone number.' });
    }

    const isFirst = !customer.addresses || customer.addresses.length === 0;
    const makeDefault = Boolean(req.body.isDefault) || isFirst;

    if (makeDefault) {
      customer.addresses.forEach((a) => {
        a.isDefault = false;
      });
    }

    const coordsRaw = req.body.coords;
    const coords =
      coordsRaw &&
      typeof Number(coordsRaw.lat) === 'number' &&
      typeof Number(coordsRaw.lng) === 'number' &&
      Number.isFinite(Number(coordsRaw.lat)) &&
      Number.isFinite(Number(coordsRaw.lng))
        ? { lat: Number(coordsRaw.lat), lng: Number(coordsRaw.lng) }
        : undefined;

    const newAddress = {
      id: `addr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      label: String(req.body.label || 'Home').trim() || 'Home',
      address,
      landmark: String(req.body.landmark || '').trim(),
      deliveryPhone,
      isDefault: makeDefault,
      ...(coords ? { coords } : {}),
    };

    customer.addresses.push(newAddress);
    syncLegacyAddressFields(customer);
    await customer.save();
    res.status(201).json({
      address: newAddress,
      customer: sanitizeCustomer(customer.toObject()),
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/me/addresses/:addressId', requireAuth, async (req, res) => {
  try {
    const customer = await findAuthenticatedCustomer(req.auth, false);
    if (!customer) return res.status(404).json({ error: 'Account not found.' });

    const target = customer.addresses.find((a) => a.id === req.params.addressId);
    if (!target) return res.status(404).json({ error: 'Address not found.' });

    if (typeof req.body.label === 'string' && req.body.label.trim()) {
      target.label = req.body.label.trim();
    }
    if (typeof req.body.address === 'string') {
      if (!req.body.address.trim()) {
        return res.status(400).json({ error: 'Address cannot be empty.' });
      }
      target.address = req.body.address.trim();
    }
    if (typeof req.body.landmark === 'string') {
      target.landmark = req.body.landmark.trim();
    }
    if (typeof req.body.deliveryPhone === 'string') {
      const raw = req.body.deliveryPhone.trim();
      const normalized = raw
        ? normalizePhone(raw)
        : customer.deliveryPhone || customer.phone || '';
      if (raw && !normalized) {
        return res.status(400).json({ error: 'Enter a valid delivery phone number.' });
      }
      target.deliveryPhone = normalized;
    }
    if (req.body.coords && typeof req.body.coords === 'object') {
      const lat = Number(req.body.coords.lat);
      const lng = Number(req.body.coords.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        target.coords = { lat, lng };
      }
    }
    if (req.body.isDefault === true) {
      customer.addresses.forEach((a) => {
        a.isDefault = a.id === target.id;
      });
    }

    syncLegacyAddressFields(customer);
    await customer.save();
    res.json({ customer: sanitizeCustomer(customer.toObject()) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/me/addresses/:addressId', requireAuth, async (req, res) => {
  try {
    const customer = await findAuthenticatedCustomer(req.auth, false);
    if (!customer) return res.status(404).json({ error: 'Account not found.' });

    const beforeLen = customer.addresses.length;
    const removed = customer.addresses.find((a) => a.id === req.params.addressId);
    customer.addresses = customer.addresses.filter((a) => a.id !== req.params.addressId);
    if (customer.addresses.length === beforeLen) {
      return res.status(404).json({ error: 'Address not found.' });
    }
    if (removed?.isDefault && customer.addresses.length > 0) {
      customer.addresses[0].isDefault = true;
    }

    syncLegacyAddressFields(customer);
    await customer.save();
    res.json({ customer: sanitizeCustomer(customer.toObject()) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/me/orders', requireAuth, async (req, res) => {
  try {
    const orClauses = [];
    if (req.auth.customerId) {
      orClauses.push({ accountId: String(req.auth.customerId) });
    }
    if (req.auth.phone) {
      const variants = phoneVariants(req.auth.phone);
      orClauses.push({ accountPhone: { $in: variants } });
      orClauses.push({ customerPhone: { $in: variants } });
    }
    if (orClauses.length === 0) return res.json([]);

    const orders = await Order.find({ $or: orClauses })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json(orders.map(sanitizeOrderForPublic));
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
app.post('/api/dishes', requireOwner, async (req, res) => {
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

app.patch('/api/dishes/:id', requireOwner, async (req, res) => {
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

app.delete('/api/dishes/:id', requireOwner, async (req, res) => {
  try {
    const deleted = await Dish.findOneAndDelete({ id: req.params.id }).lean();
    if (!deleted) return res.status(404).json({ error: 'Dish not found' });
    await emitDishesUpdated();
    res.json({ ok: true, id: req.params.id });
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
      upiRef = '',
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

    const ratePerKm = Math.max(0, Number(settings?.deliveryRatePerKm ?? 10) || 0);
    const minFee = Math.max(0, Number(settings?.minDeliveryFee ?? 0) || 0);
    const activeCity = (settings?.serviceCities || []).find((c) => c.active !== false);
    const computedDist =
      fulfillment === 'pickup'
        ? 0
        : computeDistanceKm(customerCoords, activeCity) ??
          (Number.isFinite(Number(distanceKm)) && Number(distanceKm) >= 0
            ? Number(distanceKm)
            : null);

    let deliveryFee = 0;
    if (fulfillment !== 'pickup') {
      if (computedDist !== null) {
        deliveryFee = Math.max(minFee, Math.round(computedDist * ratePerKm));
      } else {
        deliveryFee = Math.max(minFee, Math.round(Number(requestedDeliveryFee) || 0));
      }
    }
    const total = subtotal + deliveryFee;
    const normalizedMethod = ['UPI', 'Card', 'COD'].includes(paymentMethod)
      ? paymentMethod
      : 'COD';
    const paymentStatus =
      normalizedMethod === 'UPI' ? 'awaiting_verification' : 'cod';

    const session = verifySessionPayload(getBearerToken(req));
    const order = await Order.create({
      id: req.body.id || `OISH-${Math.floor(1000 + Math.random() * 9000)}`,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      ...(session?.customerId ? { accountId: String(session.customerId) } : {}),
      ...(session?.phone ? { accountPhone: session.phone } : {}),
      deliveryAddress: deliveryAddress.trim(),
      ...(customerCoords ? { customerCoords } : {}),
      ...(computedDist !== null ? { distanceKm: computedDist } : {}),
      fulfillment: fulfillment === 'pickup' ? 'pickup' : 'delivery',
      paymentMethod: normalizedMethod,
      paymentStatus,
      upiRef: normalizedMethod === 'UPI' ? String(upiRef || '').trim().slice(0, 60) : '',
      items: normalizedItems,
      subtotal,
      deliveryFee,
      total,
      status: 'pending',
    });

    const orders = await Order.find().sort({ createdAt: -1 }).limit(100).lean();
    io.emit('orders:updated', orders);
    emitOrderRooms(order);
    sendPushToOwners(buildOrderPushPayload(order)).catch(() => {});
    res.status(201).json(sanitizeOrderForPublic(order));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/orders/:id', requireOwner, async (req, res) => {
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
    emitOrderRooms(updated);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Earnings & Expenses
app.post('/api/earnings', requireOwner, async (req, res) => {
  try {
    const doc = await Earning.create({ ...req.body, id: `earn-${Date.now()}` });
    const earnings = await Earning.find().sort({ createdAt: -1 }).limit(100).lean();
    io.emit('earnings:updated', earnings);
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/earnings/:id', requireOwner, async (req, res) => {
  const existing = await Earning.findOne({ id: req.params.id }).lean();
  await Earning.deleteOne({ id: req.params.id });
  if (existing?.loanTxId) {
    await LoanTransaction.updateOne(
      { id: existing.loanTxId },
      { $set: { linkedEarningId: '', syncToCashbook: false } }
    );
    const loanTransactions = await LoanTransaction.find()
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    io.emit('loans:updated', {
      parties: await LoanParty.find().sort({ createdAt: -1 }).lean(),
      transactions: loanTransactions,
    });
  }
  const earnings = await Earning.find().sort({ createdAt: -1 }).limit(200).lean();
  io.emit('earnings:updated', earnings);
  res.json({ ok: true });
});

app.post('/api/expenses', requireOwner, async (req, res) => {
  try {
    const doc = await Expense.create({ ...req.body, id: `exp-${Date.now()}` });
    const expenses = await Expense.find().sort({ createdAt: -1 }).limit(200).lean();
    io.emit('expenses:updated', expenses);
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/expenses/:id', requireOwner, async (req, res) => {
  const existing = await Expense.findOne({ id: req.params.id }).lean();
  await Expense.deleteOne({ id: req.params.id });
  if (existing?.loanTxId) {
    await LoanTransaction.updateOne(
      { id: existing.loanTxId },
      { $set: { linkedExpenseId: '', syncToCashbook: false } }
    );
    const loanTransactions = await LoanTransaction.find()
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    io.emit('loans:updated', {
      parties: await LoanParty.find().sort({ createdAt: -1 }).lean(),
      transactions: loanTransactions,
    });
  }
  const expenses = await Expense.find().sort({ createdAt: -1 }).limit(200).lean();
  io.emit('expenses:updated', expenses);
  res.json({ ok: true });
});

// ---------------- Khatabook Loans (Khata) ----------------
async function broadcastLoans() {
  const [parties, transactions] = await Promise.all([
    LoanParty.find().sort({ createdAt: -1 }).lean(),
    LoanTransaction.find().sort({ createdAt: -1 }).limit(500).lean(),
  ]);
  io.emit('loans:updated', { parties, transactions });
  return { parties, transactions };
}

app.get('/api/loans', requireOwner, async (_req, res) => {
  try {
    const [parties, transactions] = await Promise.all([
      LoanParty.find().sort({ createdAt: -1 }).lean(),
      LoanTransaction.find().sort({ createdAt: -1 }).limit(500).lean(),
    ]);
    res.json({ parties, transactions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/loans/parties', requireOwner, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    if (!name) return res.status(400).json({ error: 'Party name is required.' });
    const type = req.body?.type === 'lent' ? 'lent' : 'borrowed';
    const doc = await LoanParty.create({
      id: `lp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name,
      phone: String(req.body?.phone || '').trim(),
      type,
      dueDate: String(req.body?.dueDate || '').trim(),
      notes: String(req.body?.notes || '').trim(),
    });
    await broadcastLoans();
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/loans/parties/:id', requireOwner, async (req, res) => {
  try {
    const updates = {};
    if (req.body?.name !== undefined) updates.name = String(req.body.name).trim();
    if (req.body?.phone !== undefined) updates.phone = String(req.body.phone).trim();
    if (req.body?.type === 'borrowed' || req.body?.type === 'lent') {
      updates.type = req.body.type;
    }
    if (req.body?.dueDate !== undefined) updates.dueDate = String(req.body.dueDate).trim();
    if (req.body?.notes !== undefined) updates.notes = String(req.body.notes).trim();

    const doc = await LoanParty.findOneAndUpdate(
      { id: req.params.id },
      { $set: updates },
      { new: true }
    ).lean();
    if (!doc) return res.status(404).json({ error: 'Loan party not found.' });
    await broadcastLoans();
    res.json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/loans/parties/:id', requireOwner, async (req, res) => {
  try {
    const partyId = req.params.id;
    const txs = await LoanTransaction.find({ partyId }).lean();
    const earningIds = txs.map((t) => t.linkedEarningId).filter(Boolean);
    const expenseIds = txs.map((t) => t.linkedExpenseId).filter(Boolean);

    await Promise.all([
      LoanParty.deleteOne({ id: partyId }),
      LoanTransaction.deleteMany({ partyId }),
      earningIds.length ? Earning.deleteMany({ id: { $in: earningIds } }) : Promise.resolve(),
      expenseIds.length ? Expense.deleteMany({ id: { $in: expenseIds } }) : Promise.resolve(),
    ]);

    const [, earnings, expenses] = await Promise.all([
      broadcastLoans(),
      Earning.find().sort({ createdAt: -1 }).limit(200).lean(),
      Expense.find().sort({ createdAt: -1 }).limit(200).lean(),
    ]);
    io.emit('earnings:updated', earnings);
    io.emit('expenses:updated', expenses);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/loans/transactions', requireOwner, async (req, res) => {
  try {
    const partyId = String(req.body?.partyId || '').trim();
    const direction = req.body?.direction === 'out' ? 'out' : 'in';
    const amount = Number(req.body?.amount);
    const date =
      String(req.body?.date || '').trim() || new Date().toISOString().slice(0, 10);
    const notes = String(req.body?.notes || '').trim();
    const isInterest = Boolean(req.body?.isInterest);
    const syncToCashbook = req.body?.syncToCashbook !== false;

    if (!partyId) return res.status(400).json({ error: 'Loan party is required.' });
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Amount must be greater than 0.' });
    }

    const party = await LoanParty.findOne({ id: partyId }).lean();
    if (!party) return res.status(404).json({ error: 'Loan party not found.' });

    const defaultTitle = isInterest
      ? direction === 'in'
        ? `Interest received · ${party.name}`
        : `Interest paid · ${party.name}`
      : direction === 'in'
      ? party.type === 'borrowed'
        ? `Loan taken · ${party.name}`
        : `Loan collected · ${party.name}`
      : party.type === 'borrowed'
      ? `Loan repaid · ${party.name}`
      : `Loan given · ${party.name}`;

    const title = String(req.body?.title || '').trim() || defaultTitle;
    const txId = `ltx-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    let linkedEarningId = '';
    let linkedExpenseId = '';

    if (syncToCashbook) {
      if (direction === 'in') {
        linkedEarningId = `earn-${txId}`;
        await Earning.create({
          id: linkedEarningId,
          date,
          title,
          channel: isInterest
            ? 'Interest Received'
            : party.type === 'borrowed'
            ? 'Loan Received'
            : 'Loan Collected',
          ordersCount: 1,
          amount,
          notes,
          sourceType: isInterest ? 'loan_interest' : 'loan',
          loanPartyId: partyId,
          loanTxId: txId,
        });
      } else {
        linkedExpenseId = `exp-${txId}`;
        await Expense.create({
          id: linkedExpenseId,
          date,
          title,
          category: isInterest
            ? 'Loan Interest'
            : party.type === 'borrowed'
            ? 'Loan Repayment'
            : 'Loan Given',
          amount,
          notes,
          sourceType: isInterest ? 'loan_interest' : 'loan',
          loanPartyId: partyId,
          loanTxId: txId,
        });
      }
    }

    const doc = await LoanTransaction.create({
      id: txId,
      partyId,
      direction,
      amount,
      date,
      title,
      notes,
      isInterest,
      syncToCashbook,
      linkedEarningId,
      linkedExpenseId,
    });

    const [, earnings, expenses] = await Promise.all([
      broadcastLoans(),
      syncToCashbook && direction === 'in'
        ? Earning.find().sort({ createdAt: -1 }).limit(200).lean()
        : Promise.resolve(null),
      syncToCashbook && direction === 'out'
        ? Expense.find().sort({ createdAt: -1 }).limit(200).lean()
        : Promise.resolve(null),
    ]);
    if (earnings) io.emit('earnings:updated', earnings);
    if (expenses) io.emit('expenses:updated', expenses);

    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/loans/transactions/:id', requireOwner, async (req, res) => {
  try {
    const tx = await LoanTransaction.findOne({ id: req.params.id }).lean();
    if (!tx) return res.status(404).json({ error: 'Transaction not found.' });

    await Promise.all([
      LoanTransaction.deleteOne({ id: tx.id }),
      tx.linkedEarningId
        ? Earning.deleteOne({ id: tx.linkedEarningId })
        : Promise.resolve(),
      tx.linkedExpenseId
        ? Expense.deleteOne({ id: tx.linkedExpenseId })
        : Promise.resolve(),
    ]);

    const [, earnings, expenses] = await Promise.all([
      broadcastLoans(),
      tx.linkedEarningId
        ? Earning.find().sort({ createdAt: -1 }).limit(200).lean()
        : Promise.resolve(null),
      tx.linkedExpenseId
        ? Expense.find().sort({ createdAt: -1 }).limit(200).lean()
        : Promise.resolve(null),
    ]);
    if (earnings) io.emit('earnings:updated', earnings);
    if (expenses) io.emit('expenses:updated', expenses);

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Inventory & Prep Tasks
app.post('/api/inventory', requireOwner, async (req, res) => {
  try {
    const { logExpense = true, ...fields } = req.body || {};
    const stock = Math.max(0, Number(fields.stock) || 0);
    const unitCost = Math.max(0, Number(fields.unitCost) || 0);
    const unit = String(fields.unit || 'kg').trim() || 'kg';
    const name = String(fields.name || '').trim();

    if (!name) return res.status(400).json({ error: 'Item name is required.' });

    const doc = await Inventory.create({
      ...fields,
      id: `inv-${Date.now()}`,
      name,
      category: String(fields.category || 'Ingredients').trim() || 'Ingredients',
      stock,
      parLevel: Math.max(0, Number(fields.parLevel) || 0),
      unit,
      unitCost,
    });

    if (logExpense && stock > 0 && unitCost > 0) {
      const amount = Math.round(stock * unitCost * 100) / 100;
      await Expense.create({
        id: `exp-${Date.now()}`,
        date: new Date().toISOString().slice(0, 10),
        title: `Inventory: ${name} (${stock} ${unit} @ ₹${unitCost}/${unit})`,
        category: 'Inventory',
        amount,
        notes: 'Auto-logged from Inventory Manager',
      });
      const expenses = await Expense.find().sort({ createdAt: -1 }).limit(100).lean();
      io.emit('expenses:updated', expenses);
    }

    const inventory = await Inventory.find().sort({ createdAt: -1 }).lean();
    io.emit('inventory:updated', inventory);
    res.status(201).json(doc);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/inventory/:id', requireOwner, async (req, res) => {
  try {
    const prev = await Inventory.findOne({ id: req.params.id }).lean();
    if (!prev) return res.status(404).json({ error: 'Inventory item not found.' });

    const { logExpense = false, restockQty, totalCostOverride, ...updates } = req.body || {};
    const addedQty = Number(restockQty) || 0;
    const nextUnitCost =
      updates.unitCost !== undefined
        ? Math.max(0, Number(updates.unitCost) || 0)
        : Number(prev.unitCost) || 0;

    if (addedQty > 0) {
      updates.stock = Math.round(((Number(prev.stock) || 0) + addedQty) * 100) / 100;
      updates.unitCost = nextUnitCost;
    } else if (updates.stock !== undefined) {
      updates.stock = Math.max(0, Math.round((Number(updates.stock) || 0) * 100) / 100);
    }

    const updated = await Inventory.findOneAndUpdate(
      { id: req.params.id },
      { $set: updates },
      { new: true }
    ).lean();

    const stockDelta =
      addedQty > 0
        ? addedQty
        : logExpense && updates.stock !== undefined
        ? Math.max(0, updated.stock - (Number(prev.stock) || 0))
        : 0;

    if ((addedQty > 0 || logExpense) && stockDelta > 0) {
      const amount =
        totalCostOverride !== undefined && Number(totalCostOverride) > 0
          ? Math.round(Number(totalCostOverride) * 100) / 100
          : Math.round(stockDelta * nextUnitCost * 100) / 100;

      if (amount > 0) {
        await Expense.create({
          id: `exp-${Date.now()}`,
          date: new Date().toISOString().slice(0, 10),
          title: `Restock: ${updated.name} (+${stockDelta} ${updated.unit} @ ₹${nextUnitCost}/${updated.unit})`,
          category: 'Inventory',
          amount,
          notes: 'Auto-logged from Inventory Manager',
        });
        const expenses = await Expense.find().sort({ createdAt: -1 }).limit(100).lean();
        io.emit('expenses:updated', expenses);
      }
    }

    const inventory = await Inventory.find().sort({ createdAt: -1 }).lean();
    io.emit('inventory:updated', inventory);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/inventory/:id', requireOwner, async (req, res) => {
  try {
    await Inventory.deleteOne({ id: req.params.id });
    const inventory = await Inventory.find().sort({ createdAt: -1 }).lean();
    io.emit('inventory:updated', inventory);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/tasks', requireOwner, async (req, res) => {
  const doc = await PrepTask.create({ ...req.body, id: `task-${Date.now()}` });
  res.status(201).json(doc);
});

app.patch('/api/tasks/:id', requireOwner, async (req, res) => {
  const updated = await PrepTask.findOneAndUpdate(
    { id: req.params.id },
    { $set: req.body },
    { new: true }
  ).lean();
  res.json(updated);
});

// Kitchen Settings (Open/Closed, Operating Hours, Service Cities)
app.patch('/api/settings', requireOwner, async (req, res) => {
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

let lastBroadcastOpen = null;

async function ensureSparseCustomerIndexes() {
  try {
    const indexes = await Customer.collection.indexes();
    const phoneIdx = indexes.find((idx) => idx.name === 'phone_1');
    if (phoneIdx && !phoneIdx.sparse) {
      await Customer.collection.dropIndex('phone_1');
      await Customer.collection.createIndex({ phone: 1 }, { unique: true, sparse: true });
      console.log('Migrated customers.phone_1 index to sparse unique');
    }
    // Clean any legacy phone: null fields so sparse index skips them
    await Customer.collection.updateMany({ phone: null }, { $unset: { phone: '' } });
  } catch (err) {
    console.warn('Index check skipped:', err.message);
  }
}

async function start() {
  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB');
  await ensureSparseCustomerIndexes();
  if (process.env.SEED_DEMO_DATA === 'true') {
    await seedIfEmpty();
  }
  server.listen(PORT, () => {
    console.log(`Oishii Cloud Box API running on port ${PORT}`);
  });

  // Automatically broadcast open/closed transitions caused by operating hours
  setInterval(async () => {
    try {
      const settings = await KitchenSettings.findOne({ key: 'default' }).lean();
      const pub = formatPublicSettings(settings);
      if (lastBroadcastOpen !== null && lastBroadcastOpen !== pub.isOpenNow) {
        io.emit('settings:public:updated', pub);
      }
      lastBroadcastOpen = pub.isOpenNow;
    } catch {
      // ignore transient errors
    }
  }, 30000);

  // Optional keep-alive ping to reduce Render free-tier sleep
  // Set KEEP_ALIVE_URL (or rely on Render's RENDER_EXTERNAL_URL). Disable with DISABLE_KEEP_ALIVE=true
  const keepAliveBase = (
    process.env.KEEP_ALIVE_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (keepAliveBase && process.env.DISABLE_KEEP_ALIVE !== 'true') {
    const healthUrl = `${keepAliveBase}/health`;
    const intervalMs = Math.max(
      60000,
      Number(process.env.KEEP_ALIVE_INTERVAL_MS) || 10 * 60 * 1000
    );
    console.log(`Keep-alive ping enabled: ${healthUrl} every ${Math.round(intervalMs / 60000)}m`);
    setInterval(async () => {
      try {
        await fetch(healthUrl, { method: 'GET' });
      } catch (err) {
        console.warn('Keep-alive ping failed:', err.message);
      }
    }, intervalMs);
  }
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
