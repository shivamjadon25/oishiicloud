import {
  Dish,
  Inventory,
  KitchenSettings,
  PrepTask,
} from './models/Schemas.js';

export async function seedIfEmpty() {
  const settingsCount = await KitchenSettings.countDocuments();
  if (settingsCount === 0) {
    await KitchenSettings.create({
      key: 'default',
      manualKitchenOpen: true,
      operatingHours: {
        openTime: '17:00',
        closeTime: '02:00',
        autoSchedule: true,
      },
      serviceCities: [
        {
          id: 'city-agra',
          name: 'Agra',
          address: 'Sanjay Place / Civil Lines, Agra',
          lat: 27.1767,
          lng: 78.0081,
          radiusKm: 20,
          active: true,
        },
      ],
    });
  }

  const dishCount = await Dish.countDocuments();
  if (dishCount === 0) {
    await Dish.insertMany([
      {
        id: 'dish-teriyaki-bento',
        name: 'Teriyaki Chicken Bento',
        category: 'Bento',
        description: 'Glazed grilled chicken thigh, steamed Koshihikari rice, tamagoyaki, edamame & pickled ginger.',
        image: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=700&q=80',
        sellingPrice: 389,
        prepTimeMins: 18,
        dietType: 'non-veg',
        isVisible: true,
        inStock: true,
        dailyTarget: 25,
        soldToday: 0,
        ingredients: [
          { name: 'Boneless Chicken Thigh', qty: 180, unit: 'g', cost: 64 },
          { name: 'Koshihikari Sushi Rice', qty: 200, unit: 'g', cost: 28 },
          { name: 'House Teriyaki Glaze', qty: 45, unit: 'ml', cost: 18 },
        ],
        steps: [
          'Sear marinated chicken thigh skin-side down for 4 mins.',
          'Brush with house teriyaki glaze and slice.',
          'Pack steamed rice and sides into bento compartments.',
        ],
        packingNote: 'Keep warm glaze in a 30ml leak-proof cup; apply tamper seal.',
      },
      {
        id: 'dish-gyoza',
        name: 'Pan-Seared Edamame Gyoza (6pc)',
        category: 'Sides',
        description: 'Crisp-bottomed handmade dumplings with edamame, water chestnut & ginger.',
        image: 'https://images.unsplash.com/photo-1496116218417-1a781b1c416c?auto=format&fit=crop&w=700&q=80',
        sellingPrice: 229,
        prepTimeMins: 12,
        dietType: 'veg',
        isVisible: true,
        inStock: true,
        dailyTarget: 30,
        soldToday: 0,
        ingredients: [
          { name: 'Gyoza Wrappers', qty: 6, unit: 'pc', cost: 18 },
          { name: 'Edamame & Shiitake Filling', qty: 120, unit: 'g', cost: 38 },
        ],
        steps: [
          'Pan-fry gyoza for 2 mins until golden bottoms form.',
          'Add 50ml water, cover, and steam 4 mins.',
        ],
        packingNote: 'Use vented kraft box so steam escapes.',
      },
    ]);
  }

  const invCount = await Inventory.countDocuments();
  if (invCount === 0) {
    await Inventory.insertMany([
      { id: 'inv-1', name: 'Koshihikari Sushi Rice', category: 'Dry Goods', stock: 14, parLevel: 10, unit: 'kg', unitCost: 140 },
      { id: 'inv-2', name: 'Kraft Bento Boxes', category: 'Packaging', stock: 42, parLevel: 60, unit: 'pcs', unitCost: 18 },
    ]);
  }

  const taskCount = await PrepTask.countDocuments();
  if (taskCount === 0) {
    await PrepTask.insertMany([
      { id: 'task-1', shift: 'Opening', title: 'Check chiller & freezer temperatures (2°C / -18°C)', done: false },
      { id: 'task-2', shift: 'Closing', title: 'Sanitize prep tables, knives & portion scales', done: false },
    ]);
  }
}
