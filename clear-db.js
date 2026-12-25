import 'dotenv/config';
import mongoose from 'mongoose';
import {
  Customer,
  Dish,
  Earning,
  Expense,
  Inventory,
  KitchenSettings,
  Order,
  OtpCode,
  PrepTask,
} from './models/Schemas.js';

const confirmed = process.argv.includes('--confirm');
const includeSettings = process.argv.includes('--all');

if (!confirmed) {
  console.log('Dry run only — nothing was deleted.');
  console.log('Run: node clear-db.js --confirm          (keeps KitchenSettings)');
  console.log('Run: node clear-db.js --confirm --all    (also clears KitchenSettings)');
  process.exit(0);
}

const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
  console.error('Missing MONGODB_URI in environment variables.');
  process.exit(1);
}

async function run() {
  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB');

  const targets = [
    ['dishes', Dish],
    ['orders', Order],
    ['customers', Customer],
    ['otpcodes', OtpCode],
    ['earnings', Earning],
    ['expenses', Expense],
    ['inventory', Inventory],
    ['preptasks', PrepTask],
  ];

  if (includeSettings) {
    targets.push(['kitchensettings', KitchenSettings]);
  }

  for (const [name, Model] of targets) {
    const result = await Model.deleteMany({});
    console.log(`Cleared ${name}: ${result.deletedCount} deleted`);
  }

  await mongoose.disconnect();
  console.log('Done! Database is clean and ready for real data.');
}

run().catch((err) => {
  console.error('Failed to clear database:', err);
  process.exit(1);
});
