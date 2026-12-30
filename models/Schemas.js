import mongoose from 'mongoose';

const IngredientSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    qty: { type: Number, required: true },
    unit: { type: String, required: true },
    cost: { type: Number, required: true },
  },
  { _id: false }
);

const DishSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    category: {
      type: String,
      required: true,
      trim: true,
    },
    description: { type: String, default: '' },
    image: { type: String, default: '' },
    sellingPrice: { type: Number, required: true },
    prepTimeMins: { type: Number, default: 15 },
    dietType: { type: String, enum: ['veg', 'egg', 'non-veg'], default: 'veg' },
    isVisible: { type: Boolean, default: true },
    inStock: { type: Boolean, default: true },
    dailyTarget: { type: Number, default: 20 },
    soldToday: { type: Number, default: 0 },
    ingredients: { type: [IngredientSchema], default: [] },
    steps: { type: [String], default: [] },
    packingNote: { type: String, default: '' },
  },
  { timestamps: true }
);

const OrderItemSchema = new mongoose.Schema(
  {
    dishId: { type: String, required: true },
    name: { type: String, required: true },
    qty: { type: Number, required: true },
    unitPrice: { type: Number, required: true },
    notes: { type: String },
  },
  { _id: false }
);

const CoordsSchema = new mongoose.Schema(
  {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
  },
  { _id: false }
);

const OrderSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    customerName: { type: String, required: true },
    customerPhone: { type: String, required: true, index: true },
    accountId: { type: String, index: true },
    accountPhone: { type: String, index: true },
    deliveryAddress: { type: String, required: true },
    customerCoords: { type: CoordsSchema },
    distanceKm: { type: Number },
    fulfillment: { type: String, enum: ['delivery', 'pickup'], default: 'delivery' },
    paymentMethod: { type: String, enum: ['UPI', 'Card', 'COD'], default: 'UPI' },
    paymentStatus: {
      type: String,
      enum: ['pending', 'awaiting_verification', 'paid', 'cod'],
      default: 'cod',
    },
    upiRef: { type: String, default: '', trim: true },
    items: { type: [OrderItemSchema], required: true },
    subtotal: { type: Number, required: true },
    deliveryFee: { type: Number, default: 0 },
    total: { type: Number, required: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'preparing', 'out_for_delivery', 'delivered', 'declined'],
      default: 'pending',
    },
    estimatedDeliveryMins: { type: Number, default: 30 },
    declineReason: { type: String },
  },
  { timestamps: true }
);

const AddressSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, default: 'Home' },
    address: { type: String, required: true },
    landmark: { type: String, default: '' },
    deliveryPhone: { type: String, default: '' },
    isDefault: { type: Boolean, default: false },
    coords: { type: CoordsSchema },
  },
  { _id: false }
);

const CustomerSchema = new mongoose.Schema(
  {
    phone: { type: String, unique: true, sparse: true },
    email: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    googleSub: { type: String, unique: true, sparse: true },
    avatar: { type: String, default: '' },
    deliveryPhone: { type: String, default: '' },
    name: { type: String, default: '' },
    address: { type: String, default: '' },
    landmark: { type: String, default: '' },
    addresses: { type: [AddressSchema], default: [] },
    coords: { type: CoordsSchema },
    distanceKm: { type: Number },
    verified: { type: Boolean, default: false },
    lastLoginAt: { type: Date },
  },
  { timestamps: true }
);

const OtpCodeSchema = new mongoose.Schema(
  {
    phone: { type: String, required: true, unique: true, index: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    resendAfter: { type: Date, required: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: true }
);

const EarningSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    date: { type: String, required: true },
    title: { type: String, required: true },
    channel: { type: String, required: true },
    ordersCount: { type: Number, default: 1 },
    amount: { type: Number, required: true },
    notes: { type: String },
    sourceType: {
      type: String,
      enum: ['manual', 'order', 'inventory', 'loan', 'loan_interest'],
      default: 'manual',
    },
    loanPartyId: { type: String, index: true },
    loanTxId: { type: String, index: true },
  },
  { timestamps: true }
);

const ExpenseSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    date: { type: String, required: true },
    title: { type: String, required: true },
    category: { type: String, required: true },
    amount: { type: Number, required: true },
    notes: { type: String },
    sourceType: {
      type: String,
      enum: ['manual', 'order', 'inventory', 'loan', 'loan_interest'],
      default: 'manual',
    },
    loanPartyId: { type: String, index: true },
    loanTxId: { type: String, index: true },
  },
  { timestamps: true }
);

const LoanPartySchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, default: '', trim: true },
    type: { type: String, enum: ['borrowed', 'lent'], default: 'borrowed' },
    dueDate: { type: String, default: '' },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

const LoanTransactionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    partyId: { type: String, required: true, index: true },
    direction: { type: String, enum: ['in', 'out'], required: true },
    amount: { type: Number, required: true },
    date: { type: String, required: true },
    title: { type: String, default: '' },
    notes: { type: String, default: '' },
    isInterest: { type: Boolean, default: false },
    syncToCashbook: { type: Boolean, default: true },
    linkedEarningId: { type: String, default: '' },
    linkedExpenseId: { type: String, default: '' },
  },
  { timestamps: true }
);

const InventorySchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    category: { type: String, required: true },
    stock: { type: Number, default: 0 },
    parLevel: { type: Number, default: 5 },
    unit: { type: String, default: 'kg' },
    unitCost: { type: Number, default: 0 },
  },
  { timestamps: true }
);

const PrepTaskSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    shift: { type: String, enum: ['Opening', 'Service', 'Closing'], default: 'Opening' },
    title: { type: String, required: true },
    done: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const ServiceCitySchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    address: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    radiusKm: { type: Number, default: 20 },
    active: { type: Boolean, default: true },
  },
  { _id: false }
);

const KitchenSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    manualKitchenOpen: { type: Boolean, default: true },
    operatingHours: {
      openTime: { type: String, default: '17:00' },
      closeTime: { type: String, default: '02:00' },
      autoSchedule: { type: Boolean, default: true },
    },
    serviceCities: { type: [ServiceCitySchema], default: [] },
    deliveryRatePerKm: { type: Number, default: 10 },
    minDeliveryFee: { type: Number, default: 0 },
    upiId: { type: String, default: '', trim: true },
    upiName: { type: String, default: 'Oishii Cloud Box', trim: true },
  },
  { timestamps: true }
);

const PushSubscriptionSchema = new mongoose.Schema(
  {
    endpoint: { type: String, required: true, unique: true, index: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    ownerEmail: { type: String, default: '', lowercase: true, trim: true, index: true },
    userAgent: { type: String, default: '' },
  },
  { timestamps: true }
);

export const Dish = mongoose.model('Dish', DishSchema);
export const Order = mongoose.model('Order', OrderSchema);
export const Customer = mongoose.model('Customer', CustomerSchema);
export const OtpCode = mongoose.model('OtpCode', OtpCodeSchema);
export const Earning = mongoose.model('Earning', EarningSchema);
export const Expense = mongoose.model('Expense', ExpenseSchema);
export const LoanParty = mongoose.model('LoanParty', LoanPartySchema);
export const LoanTransaction = mongoose.model('LoanTransaction', LoanTransactionSchema);
export const Inventory = mongoose.model('Inventory', InventorySchema);
export const PrepTask = mongoose.model('PrepTask', PrepTaskSchema);
export const KitchenSettings = mongoose.model('KitchenSettings', KitchenSettingsSchema);
export const PushSubscription = mongoose.model('PushSubscription', PushSubscriptionSchema);
