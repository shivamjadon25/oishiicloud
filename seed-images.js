import 'dotenv/config';
import mongoose from 'mongoose';
import { Dish } from './models/Schemas.js';

const IMG = {
  paratha: 'https://images.unsplash.com/photo-1626074353765-517a681e40be?auto=format&fit=crop&w=800&q=80',
  ramenShoyu: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?auto=format&fit=crop&w=800&q=80',
  ramenMiso: 'https://images.unsplash.com/photo-1557872943-16a5ac26437e?auto=format&fit=crop&w=800&q=80',
  ramenSpicy: 'https://images.unsplash.com/photo-1617093727343-374698b1b08d?auto=format&fit=crop&w=800&q=80',
  maggi: 'https://images.unsplash.com/photo-1612929633738-8fe44f7ec841?auto=format&fit=crop&w=800&q=80',
  maggiSpicy: 'https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=800&q=80',
  burgerVeg: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=800&q=80',
  burgerCheese: 'https://images.unsplash.com/photo-1550547660-d9450f859349?auto=format&fit=crop&w=800&q=80',
  momosSteamed: 'https://images.unsplash.com/photo-1534422298391-e4f8c172dddb?auto=format&fit=crop&w=800&q=80',
  momosFried: 'https://images.unsplash.com/photo-1496116218417-1a781b1c416c?auto=format&fit=crop&w=800&q=80',
  noodles: 'https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=800&q=80',
  friedRice: 'https://images.unsplash.com/photo-1603133872878-684f208fb84b?auto=format&fit=crop&w=800&q=80',
  fries: 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=800&q=80',
  friesPeri: 'https://images.unsplash.com/photo-1541592106381-b31e9677c0e5?auto=format&fit=crop&w=800&q=80',
  sandwichClassic: 'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?auto=format&fit=crop&w=800&q=80',
  sandwichGrilled: 'https://images.unsplash.com/photo-1528736235302-52922df5c122?auto=format&fit=crop&w=800&q=80',
  curd: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?auto=format&fit=crop&w=800&q=80',
  butter: 'https://images.unsplash.com/photo-1589985270826-4b7bb135bc9d?auto=format&fit=crop&w=800&q=80',
  pickle: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=800&q=80',
  chutney: 'https://images.unsplash.com/photo-1540420773420-3366772f4999?auto=format&fit=crop&w=800&q=80',
  cheese: 'https://images.unsplash.com/photo-1486297678162-eb2a19b0a32d?auto=format&fit=crop&w=800&q=80',
  paneer: 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?auto=format&fit=crop&w=800&q=80',
  corn: 'https://images.unsplash.com/photo-1551754655-cd27e38d2076?auto=format&fit=crop&w=800&q=80',
};

function pickImageForDish(dish) {
  const name = (dish.name || '').toLowerCase();
  const cat = (dish.category || '').toLowerCase();

  if (cat === 'paratha' || name.includes('paratha')) {
    if (name.includes('paneer')) return IMG.paneer;
    return IMG.paratha;
  }
  if (cat === 'ramen' || name.includes('ramen')) {
    if (name.includes('miso')) return IMG.ramenMiso;
    if (name.includes('spicy') || name.includes('chilli') || name.includes('tantan'))
      return IMG.ramenSpicy;
    return IMG.ramenShoyu;
  }
  if (cat === 'maggi' || name.includes('maggi')) {
    if (
      name.includes('schezwan') ||
      name.includes('peri') ||
      name.includes('tandoori') ||
      name.includes('loaded')
    )
      return IMG.maggiSpicy;
    return IMG.maggi;
  }
  if (cat === 'burgers' || name.includes('burger')) {
    if (name.includes('cheese') || name.includes('paneer')) return IMG.burgerCheese;
    return IMG.burgerVeg;
  }
  if (cat === 'momos' || name.includes('momo')) {
    return name.includes('fried') ? IMG.momosFried : IMG.momosSteamed;
  }
  if (cat === 'chinese') {
    if (name.includes('rice')) return IMG.friedRice;
    return IMG.noodles;
  }
  if (cat === 'fast food' || name.includes('fries')) {
    return name.includes('peri') ? IMG.friesPeri : IMG.fries;
  }
  if (cat === 'sandwich' || name.includes('sandwich')) {
    return name.includes('grilled') ? IMG.sandwichGrilled : IMG.sandwichClassic;
  }
  if (cat === 'extras') {
    if (name.includes('curd')) return IMG.curd;
    if (name.includes('butter')) return IMG.butter;
    if (name.includes('pickle')) return IMG.pickle;
    if (name.includes('chutney')) return IMG.chutney;
    if (name.includes('cheese')) return IMG.cheese;
    if (name.includes('paneer')) return IMG.paneer;
    if (name.includes('corn')) return IMG.corn;
  }
  return IMG.paratha;
}

async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('Missing MONGODB_URI');
    process.exit(1);
  }
  await mongoose.connect(uri);
  console.log('Connected to MongoDB');

  const dishes = await Dish.find({});
  let updated = 0;
  for (const dish of dishes) {
    if (!dish.image || !dish.image.trim()) {
      dish.image = pickImageForDish(dish);
      await dish.save();
      updated += 1;
    }
  }

  console.log(`Updated default images for ${updated}/${dishes.length} dishes.`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('Failed to seed dish images:', err);
  process.exit(1);
});
