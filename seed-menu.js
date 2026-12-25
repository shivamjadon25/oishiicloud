import 'dotenv/config';
import mongoose from 'mongoose';
import { Dish } from './models/Schemas.js';

const MENU_ITEMS = [
  // Paratha
  { id: 'paratha-plain-aloo', name: 'Plain Aloo Paratha', category: 'Paratha', sellingPrice: 40, prepTimeMins: 12 },
  { id: 'paratha-butter-aloo', name: 'Butter Aloo Paratha', category: 'Paratha', sellingPrice: 50, prepTimeMins: 12 },
  { id: 'paratha-special-aloo', name: 'Special Aloo Paratha', category: 'Paratha', sellingPrice: 60, prepTimeMins: 15 },
  { id: 'paratha-onion-aloo', name: 'Onion Aloo Paratha', category: 'Paratha', sellingPrice: 60, prepTimeMins: 15 },
  { id: 'paratha-cheese-aloo', name: 'Cheese Aloo Paratha', category: 'Paratha', sellingPrice: 80, prepTimeMins: 15 },
  { id: 'paratha-paneer-aloo', name: 'Paneer Aloo Paratha', category: 'Paratha', sellingPrice: 90, prepTimeMins: 15 },

  // Ramen
  { id: 'ramen-veg-shoyu', name: 'Veg Shoyu Ramen', category: 'Ramen', description: 'Soy broth, veggies, spring onion', sellingPrice: 129, prepTimeMins: 15 },
  { id: 'ramen-miso', name: 'Miso Ramen', category: 'Ramen', description: 'Creamy miso broth, corn, butter', sellingPrice: 139, prepTimeMins: 15 },
  { id: 'ramen-spicy-chilli-garlic', name: 'Spicy Chilli Garlic Ramen', category: 'Ramen', description: 'Hot garlic broth, chilli oil', sellingPrice: 149, prepTimeMins: 15 },
  { id: 'ramen-tantan', name: 'Tantan Ramen', category: 'Ramen', description: 'Sesame and peanut broth, mildly spicy', sellingPrice: 149, prepTimeMins: 15 },

  // Maggi
  { id: 'maggi-plain', name: 'Plain Maggi', category: 'Maggi', sellingPrice: 40, prepTimeMins: 10 },
  { id: 'maggi-masala', name: 'Masala Maggi', category: 'Maggi', sellingPrice: 50, prepTimeMins: 10 },
  { id: 'maggi-butter', name: 'Butter Maggi', category: 'Maggi', sellingPrice: 60, prepTimeMins: 10 },
  { id: 'maggi-veg', name: 'Veg Maggi', category: 'Maggi', sellingPrice: 60, prepTimeMins: 12 },
  { id: 'maggi-double-masala', name: 'Double Masala Maggi', category: 'Maggi', sellingPrice: 60, prepTimeMins: 10 },
  { id: 'maggi-cheese', name: 'Cheese Maggi', category: 'Maggi', sellingPrice: 70, prepTimeMins: 12 },
  { id: 'maggi-schezwan', name: 'Schezwan Maggi', category: 'Maggi', sellingPrice: 70, prepTimeMins: 12 },
  { id: 'maggi-peri-peri', name: 'Peri Peri Maggi', category: 'Maggi', sellingPrice: 70, prepTimeMins: 12 },
  { id: 'maggi-tandoori', name: 'Tandoori Maggi', category: 'Maggi', sellingPrice: 80, prepTimeMins: 12 },
  { id: 'maggi-paneer', name: 'Paneer Maggi', category: 'Maggi', sellingPrice: 90, prepTimeMins: 12 },
  { id: 'maggi-cheese-corn', name: 'Cheese Corn Maggi', category: 'Maggi', sellingPrice: 90, prepTimeMins: 12 },
  { id: 'maggi-special-loaded', name: 'Special Loaded Maggi', category: 'Maggi', sellingPrice: 100, prepTimeMins: 15 },

  // Burgers
  { id: 'burger-veg', name: 'Veg Burger', category: 'Burgers', sellingPrice: 59, prepTimeMins: 10 },
  { id: 'burger-cheese', name: 'Cheese Burger', category: 'Burgers', sellingPrice: 79, prepTimeMins: 10 },
  { id: 'burger-paneer', name: 'Paneer Burger', category: 'Burgers', sellingPrice: 99, prepTimeMins: 12 },

  // Momos
  { id: 'momos-veg-steamed', name: 'Veg Steamed Momos', category: 'Momos', sellingPrice: 69, prepTimeMins: 12 },
  { id: 'momos-veg-fried', name: 'Veg Fried Momos', category: 'Momos', sellingPrice: 79, prepTimeMins: 12 },
  { id: 'momos-paneer-steamed', name: 'Paneer Steamed Momos', category: 'Momos', sellingPrice: 89, prepTimeMins: 12 },
  { id: 'momos-paneer-fried', name: 'Paneer Fried Momos', category: 'Momos', sellingPrice: 99, prepTimeMins: 12 },

  // Chinese
  { id: 'chinese-veg-noodles', name: 'Veg Noodles', category: 'Chinese', sellingPrice: 99, prepTimeMins: 15 },
  { id: 'chinese-veg-fried-rice', name: 'Veg Fried Rice', category: 'Chinese', sellingPrice: 109, prepTimeMins: 15 },
  { id: 'chinese-hakka-noodles', name: 'Hakka Noodles', category: 'Chinese', sellingPrice: 119, prepTimeMins: 15 },

  // Fast Food
  { id: 'fastfood-french-fries', name: 'French Fries', category: 'Fast Food', sellingPrice: 69, prepTimeMins: 10 },
  { id: 'fastfood-peri-peri-fries', name: 'Peri Peri Fries', category: 'Fast Food', sellingPrice: 89, prepTimeMins: 10 },

  // Sandwich (Classic & Grilled)
  { id: 'sandwich-veg', name: 'Veg Sandwich', category: 'Sandwich', description: 'Classic', sellingPrice: 59, prepTimeMins: 10 },
  { id: 'sandwich-aloo', name: 'Aloo Sandwich', category: 'Sandwich', description: 'Classic', sellingPrice: 69, prepTimeMins: 10 },
  { id: 'sandwich-cheese', name: 'Cheese Sandwich', category: 'Sandwich', description: 'Classic', sellingPrice: 79, prepTimeMins: 10 },
  { id: 'sandwich-corn', name: 'Corn Sandwich', category: 'Sandwich', description: 'Classic', sellingPrice: 79, prepTimeMins: 10 },
  { id: 'sandwich-veg-grilled', name: 'Veg Grilled Sandwich', category: 'Sandwich', description: 'Grilled', sellingPrice: 89, prepTimeMins: 12 },
  { id: 'sandwich-cheese-grilled', name: 'Cheese Grilled Sandwich', category: 'Sandwich', description: 'Grilled', sellingPrice: 99, prepTimeMins: 12 },
  { id: 'sandwich-paneer-grilled', name: 'Paneer Grilled Sandwich', category: 'Sandwich', description: 'Grilled', sellingPrice: 109, prepTimeMins: 12 },
  { id: 'sandwich-corn-cheese-grilled', name: 'Corn Cheese Grilled Sandwich', category: 'Sandwich', description: 'Grilled', sellingPrice: 109, prepTimeMins: 12 },

  // Extras (Sides & Toppings)
  { id: 'extra-curd', name: 'Curd', category: 'Extras', description: 'Side', sellingPrice: 20, prepTimeMins: 2 },
  { id: 'extra-butter', name: 'Butter', category: 'Extras', description: 'Side', sellingPrice: 10, prepTimeMins: 2 },
  { id: 'extra-pickle', name: 'Pickle', category: 'Extras', description: 'Side', sellingPrice: 10, prepTimeMins: 2 },
  { id: 'extra-green-chutney', name: 'Extra Green Chutney', category: 'Extras', description: 'Side', sellingPrice: 10, prepTimeMins: 2 },
  { id: 'extra-cheese', name: 'Extra Cheese', category: 'Extras', description: 'Topping', sellingPrice: 20, prepTimeMins: 2 },
  { id: 'extra-paneer', name: 'Extra Paneer', category: 'Extras', description: 'Topping', sellingPrice: 25, prepTimeMins: 2 },
  { id: 'extra-corn', name: 'Extra Corn', category: 'Extras', description: 'Topping', sellingPrice: 15, prepTimeMins: 2 },
  { id: 'extra-butter-topping', name: 'Extra Butter', category: 'Extras', description: 'Topping', sellingPrice: 10, prepTimeMins: 2 },
];

async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('Missing MONGODB_URI');
    process.exit(1);
  }
  await mongoose.connect(uri);
  console.log('Connected to MongoDB');

  for (const item of MENU_ITEMS) {
    await Dish.findOneAndUpdate(
      { id: item.id },
      {
        $set: {
          ...item,
          description: item.description || '',
          dietType: 'veg',
          isVisible: true,
          inStock: true,
        },
        $setOnInsert: {
          image: '',
          dailyTarget: 20,
          soldToday: 0,
          ingredients: [],
          steps: [],
          packingNote: '',
        },
      },
      { upsert: true, new: true }
    );
  }

  const total = await Dish.countDocuments();
  console.log(`Seeded ${MENU_ITEMS.length} menu items. Total dishes in DB: ${total}`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('Failed to seed menu:', err);
  process.exit(1);
});
