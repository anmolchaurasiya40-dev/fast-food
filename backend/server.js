const express = require('express');
  const path = require('path');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = 'fastcook_super_secret_key_2026';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));
const db = new sqlite3.Database(path.join(__dirname, 'fastcook.db'));

const dbRun = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });

const dbGet = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
  });

const dbAll = (sql, params = []) =>
  new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });

// Coupon Discount Helper (Backend par hi calculate hoga taaki koi fake discount na laga sake)
async function calculateCouponDiscount(code, subtotal) {
  if (!code) return { valid: false, discount: 0, error: 'Coupon code enter karein' };
  const cleanCode = String(code).trim().toUpperCase();
  const coupon = await dbGet(`SELECT * FROM coupons WHERE code = ? AND is_active = 1`, [cleanCode]);
  if (!coupon) return { valid: false, discount: 0, error: 'Invalid ya inactive coupon code' };
  if (subtotal < coupon.min_order) {
    return { valid: false, discount: 0, error: `Is coupon ke liye minimum ₹${coupon.min_order} ka order zaroori hai` };
  }

  let discount = 0;
  if (coupon.discount_type === 'PERCENT') {
    discount = Math.round((subtotal * coupon.discount_value) / 100);
    if (coupon.max_discount && discount > coupon.max_discount) {
      discount = coupon.max_discount;
    }
  } else {
    discount = coupon.discount_value;
  }

  if (discount > subtotal) discount = subtotal;
  return { valid: true, code: coupon.code, discount, coupon };
}

async function initDB() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT,
      password TEXT NOT NULL,
      role TEXT DEFAULT 'customer',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS restaurants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      address TEXT NOT NULL,
      rating REAL DEFAULT 4.2,
      delivery_time TEXT DEFAULT '30-35 mins',
      image_url TEXT,
      is_open INTEGER DEFAULT 1
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS menu_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      restaurant_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      price REAL NOT NULL,
      category TEXT DEFAULT 'Main Course',
      is_veg INTEGER DEFAULT 1,
      image_url TEXT,
      is_available INTEGER DEFAULT 1,
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      restaurant_id INTEGER NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      delivery_address TEXT NOT NULL,
      items_json TEXT NOT NULL,
      total_amount REAL NOT NULL,
      payment_method TEXT DEFAULT 'COD',
      status TEXT DEFAULT 'Placed',
      delivery_boy_id INTEGER,
      delivery_boy_name TEXT,
      coupon_code TEXT,
      discount_amount REAL DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (restaurant_id) REFERENCES restaurants(id)
    )
  `);

  await dbRun(`
    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      discount_type TEXT DEFAULT 'PERCENT',
      discount_value REAL NOT NULL,
      max_discount REAL DEFAULT 150,
      min_order REAL DEFAULT 150,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Purane database mein naye columns safely add karein
  try { await dbRun(`ALTER TABLE orders ADD COLUMN delivery_boy_id INTEGER`); } catch {}
  try { await dbRun(`ALTER TABLE orders ADD COLUMN delivery_boy_name TEXT`); } catch {}
  try { await dbRun(`ALTER TABLE orders ADD COLUMN coupon_code TEXT`); } catch {}
  try { await dbRun(`ALTER TABLE orders ADD COLUMN discount_amount REAL DEFAULT 0`); } catch {}

  // Default Admin Account
  const adminExists = await dbGet(`SELECT id FROM users WHERE email = ?`, ['admin@fastcook.in']);
  if (!adminExists) {
    const hash = bcrypt.hashSync('admin123', 10);
    await dbRun(
      `INSERT INTO users (name, email, phone, password, role) VALUES (?, ?, ?, ?, ?)`,
      ['Fast Cook Admin', 'admin@fastcook.in', '9999999999', hash, 'admin']
    );
    console.log('Default Admin created: admin@fastcook.in / admin123');
  }

  // Default Delivery Boy Account
  const riderExists = await dbGet(`SELECT id FROM users WHERE email = ?`, ['rider@fastcook.in']);
  if (!riderExists) {
    const hash = bcrypt.hashSync('rider123', 10);
    await dbRun(
      `INSERT INTO users (name, email, phone, password, role) VALUES (?, ?, ?, ?, ?)`,
      ['Rahul Rider', 'rider@fastcook.in', '8888888888', hash, 'delivery']
    );
    console.log('Default Rider created: rider@fastcook.in / rider123');
  }

  // Sample Coupons (sirf pehli baar)
  const couponCount = await dbGet(`SELECT COUNT(*) as count FROM coupons`);
  if (couponCount.count === 0) {
    await dbRun(
      `INSERT INTO coupons (code, discount_type, discount_value, max_discount, min_order, is_active) VALUES (?, ?, ?, ?, ?, 1)`,
      ['FAST50', 'FLAT', 50, 50, 200]
    );
    await dbRun(
      `INSERT INTO coupons (code, discount_type, discount_value, max_discount, min_order, is_active) VALUES (?, ?, ?, ?, ?, 1)`,
      ['WELCOME20', 'PERCENT', 20, 100, 150]
    );
    console.log('Sample Coupons created: FAST50 & WELCOME20');
  }

  // Sample Restaurants
  const restCount = await dbGet(`SELECT COUNT(*) as count FROM restaurants`);
  if (restCount.count === 0) {
    const r1 = await dbRun(
      `INSERT INTO restaurants (name, cuisine, address, rating, delivery_time, image_url) VALUES (?, ?, ?, ?, ?, ?)`,
      ['Royal Spice Kitchen', 'North Indian, Biryani', 'Civil Lines', 4.5, '25-30 mins', 'https://images.unsplash.com/photo-1585937421612-70a008356fbe?w=600']
    );
    const r2 = await dbRun(
      `INSERT INTO restaurants (name, cuisine, address, rating, delivery_time, image_url) VALUES (?, ?, ?, ?, ?, ?)`,
      ['Crust & Cheese Pizzeria', 'Pizza, Burgers, Fast Food', 'Station Road', 4.3, '20-25 mins', 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=600']
    );

    const sampleMenu = [
      [r1.id, 'Paneer Butter Masala', 240, 'Main Course', 1, 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?w=400'],
      [r1.id, 'Hyderabadi Veg Biryani', 210, 'Biryani', 1, 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=400'],
      [r1.id, 'Butter Naan (2 pcs)', 80, 'Breads', 1, 'https://images.unsplash.com/photo-1601050690597-df0568f70950?w=400'],
      [r2.id, 'Farmhouse Cheese Pizza', 299, 'Pizza', 1, 'https://images.unsplash.com/photo-1574071318508-1cdbab80d002?w=400'],
      [r2.id, 'Crispy Veg Burger', 129, 'Burgers', 1, 'https://images.unsplash.com/photo-1550547660-d9450f859349?w=400'],
      [r2.id, 'Peri Peri Fries', 99, 'Sides', 1, 'https://images.unsplash.com/photo-1573080496219-bb080dd4f877?w=400']
    ];
    for (const item of sampleMenu) {
      await dbRun(
        `INSERT INTO menu_items (restaurant_id, name, price, category, is_veg, image_url) VALUES (?, ?, ?, ?, ?, ?)`,
        item
      );
    }
  }
}

// ================= AUTH MIDDLEWARE =================
function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Login zaroori hai' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Session expire ho gaya hai, dobara login karein' });
  }
}

function adminMiddleware(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Sirf Admin access kar sakte hain' });
  next();
}

function deliveryMiddleware(req, res, next) {
  if (req.user.role !== 'delivery') return res.status(403).json({ error: 'Sirf Delivery Partner access kar sakte hain' });
  next();
}

// ================= AUTH ROUTES =================
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;
    if (!name || !email || !password) return res.status(400).json({ error: 'Name, email aur password required hain' });
    const hash = bcrypt.hashSync(password, 10);
    const result = await dbRun(
      `INSERT INTO users (name, email, phone, password, role) VALUES (?, ?, ?, ?, 'customer')`,
      [name, email.toLowerCase(), phone || '', hash]
    );
    const token = jwt.sign({ id: result.id, name, email, role: 'customer' }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: result.id, name, email, phone, role: 'customer' } });
  } catch {
    res.status(400).json({ error: 'Yeh email pehle se registered hai' });
  }
});

app.post('/api/auth/register-rider', async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;
    if (!name || !email || !phone || !password) return res.status(400).json({ error: 'Sabhi details bharna zaroori hai' });
    const hash = bcrypt.hashSync(password, 10);
    const result = await dbRun(
      `INSERT INTO users (name, email, phone, password, role) VALUES (?, ?, ?, ?, 'delivery')`,
      [name, email.toLowerCase(), phone, hash]
    );
    const token = jwt.sign({ id: result.id, name, email, role: 'delivery' }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({ token, user: { id: result.id, name, email, phone, role: 'delivery' } });
  } catch {
    res.status(400).json({ error: 'Yeh email pehle se registered hai' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await dbGet(`SELECT * FROM users WHERE email = ?`, [email.toLowerCase()]);
    if (!user || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({ error: 'Galat email ya password' });
    }
    const token = jwt.sign(
      { id: user.id, name: user.name, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );
    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email, phone: user.phone, role: user.role }
    });
  } catch {
    res.status(500).json({ error: 'Server error' });
  }
});

// ================= PUBLIC RESTAURANT, MENU & COUPON ROUTES =================
app.get('/api/restaurants', async (req, res) => {
  try {
    const { search } = req.query;
    const rows = search
      ? await dbAll(`SELECT * FROM restaurants WHERE name LIKE ? OR cuisine LIKE ? ORDER BY is_open DESC, rating DESC`, [`%${search}%`, `%${search}%`])
      : await dbAll(`SELECT * FROM restaurants ORDER BY is_open DESC, rating DESC`);
    res.json(rows);
  } catch {
    res.status(500).json({ error: 'Restaurants load nahi ho paaye' });
  }
});

app.get('/api/restaurants/:id', async (req, res) => {
  try {
    const restaurant = await dbGet(`SELECT * FROM restaurants WHERE id = ?`, [req.params.id]);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant nahi mila' });
    const menu = await dbAll(`SELECT * FROM menu_items WHERE restaurant_id = ?`, [req.params.id]);
    res.json({ ...restaurant, menu });
  } catch {
    res.status(500).json({ error: 'Menu load nahi ho paaya' });
  }
});

app.get('/api/coupons/active', async (req, res) => {
  try {
    const coupons = await dbAll(`SELECT code, discount_type, discount_value, max_discount, min_order FROM coupons WHERE is_active = 1 ORDER BY id DESC`);
    res.json(coupons);
  } catch {
    res.status(500).json({ error: 'Coupons load nahi ho paaye' });
  }
});

app.post('/api/coupons/validate', async (req, res) => {
  try {
    const { code, subtotal } = req.body;
    const result = await calculateCouponDiscount(code, Number(subtotal) || 0);
    if (!result.valid) return res.status(400).json({ error: result.error });
    res.json({
      valid: true,
      code: result.code,
      discount: result.discount,
      message: `${result.code} applied! ₹${result.discount} saved.`
    });
  } catch {
    res.status(500).json({ error: 'Coupon check karne mein error aaya' });
  }
});

// ================= CUSTOMER ORDER ROUTES =================
app.post('/api/orders', authMiddleware, async (req, res) => {
  try {
    const { restaurant_id, customer_phone, delivery_address, payment_method, items, coupon_code } = req.body;
    if (!restaurant_id || !delivery_address || !items || items.length === 0) {
      return res.status(400).json({ error: 'Order details incomplete hain' });
    }
    let subtotal = 0;
    const verifiedItems = [];
    for (const item of items) {
      const dbItem = await dbGet(
        `SELECT id, name, price FROM menu_items WHERE id = ? AND restaurant_id = ? AND is_available = 1`,
        [item.menu_item_id, restaurant_id]
      );
      if (!dbItem) return res.status(400).json({ error: 'Koi dish available nahi hai' });
      const qty = Math.max(1, parseInt(item.quantity) || 1);
      subtotal += dbItem.price * qty;
      verifiedItems.push({ id: dbItem.id, name: dbItem.name, price: dbItem.price, quantity: qty });
    }

    let appliedCode = null;
    let discountAmount = 0;
    if (coupon_code && coupon_code.trim()) {
      const check = await calculateCouponDiscount(coupon_code, subtotal);
      if (!check.valid) return res.status(400).json({ error: check.error });
      appliedCode = check.code;
      discountAmount = check.discount;
    }

    const deliveryFee = 30;
    const totalAmount = Math.max(0, subtotal - discountAmount) + deliveryFee;

    const result = await dbRun(
      `INSERT INTO orders (user_id, restaurant_id, customer_name, customer_phone, delivery_address, items_json, total_amount, payment_method, coupon_code, discount_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        restaurant_id,
        req.user.name,
        customer_phone || 'Not provided',
        delivery_address,
        JSON.stringify(verifiedItems),
        totalAmount,
        payment_method || 'COD',
        appliedCode,
        discountAmount
      ]
    );
    res.status(201).json({ order_id: result.id, total_amount: totalAmount, discount_amount: discountAmount, status: 'Placed' });
  } catch {
    res.status(500).json({ error: 'Order place karne mein error aaya' });
  }
});

app.get('/api/my-orders', authMiddleware, async (req, res) => {
  try {
    const orders = await dbAll(
      `SELECT o.*, r.name AS restaurant_name
       FROM orders o
       JOIN restaurants r ON o.restaurant_id = r.id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC`,
      [req.user.id]
    );
    res.json(orders.map(o => ({ ...o, items: JSON.parse(o.items_json) })));
  } catch {
    res.status(500).json({ error: 'Orders fetch nahi ho paaye' });
  }
});

// ================= DELIVERY BOY PANEL ROUTES =================
app.get('/api/delivery/dashboard', authMiddleware, deliveryMiddleware, async (req, res) => {
  try {
    const available = await dbAll(
      `SELECT o.*, r.name AS restaurant_name, r.address AS restaurant_address
       FROM orders o
       JOIN restaurants r ON o.restaurant_id = r.id
       WHERE o.delivery_boy_id IS NULL AND o.status IN ('Placed', 'Preparing')
       ORDER BY o.created_at ASC`
    );
    const myDeliveries = await dbAll(
      `SELECT o.*, r.name AS restaurant_name, r.address AS restaurant_address
       FROM orders o
       JOIN restaurants r ON o.restaurant_id = r.id
       WHERE o.delivery_boy_id = ?
       ORDER BY o.created_at DESC`,
      [req.user.id]
    );
    const active = myDeliveries.filter(o => o.status === 'Out for Delivery');
    const completed = myDeliveries.filter(o => o.status === 'Delivered');

    res.json({
      stats: {
        available_count: available.length,
        active_count: active.length,
        completed_count: completed.length,
        earnings: completed.length * 30
      },
      available: available.map(o => ({ ...o, items: JSON.parse(o.items_json) })),
      active: active.map(o => ({ ...o, items: JSON.parse(o.items_json) })),
      completed: completed.map(o => ({ ...o, items: JSON.parse(o.items_json) }))
    });
  } catch {
    res.status(500).json({ error: 'Delivery data load nahi ho paaya' });
  }
});

app.patch('/api/delivery/orders/:id/accept', authMiddleware, deliveryMiddleware, async (req, res) => {
  try {
    const order = await dbGet(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
    if (!order) return res.status(404).json({ error: 'Order nahi mila' });
    if (order.delivery_boy_id) return res.status(400).json({ error: 'Yeh order koi aur rider le chuka hai' });
    await dbRun(
      `UPDATE orders SET delivery_boy_id = ?, delivery_boy_name = ?, status = 'Out for Delivery' WHERE id = ?`,
      [req.user.id, req.user.name, req.params.id]
    );
    res.json({ message: 'Order pickup accepted! Status ab Out for Delivery hai.' });
  } catch {
    res.status(500).json({ error: 'Order accept nahi ho paaya' });
  }
});

app.patch('/api/delivery/orders/:id/deliver', authMiddleware, deliveryMiddleware, async (req, res) => {
  try {
    const order = await dbGet(`SELECT * FROM orders WHERE id = ? AND delivery_boy_id = ?`, [req.params.id, req.user.id]);
    if (!order) return res.status(404).json({ error: 'Aapka active order nahi mila' });
    await dbRun(`UPDATE orders SET status = 'Delivered' WHERE id = ?`, [req.params.id]);
    res.json({ message: 'Order delivered! ₹30 aapki earnings mein add ho gaye.' });
  } catch {
    res.status(500).json({ error: 'Status update nahi ho paaya' });
  }
});

// ================= ADMIN PANEL ROUTES =================
app.get('/api/admin/stats', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const rev = await dbGet(`SELECT COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*) AS total_orders FROM orders WHERE status != 'Cancelled'`);
    const active = await dbGet(`SELECT COUNT(*) AS active_orders FROM orders WHERE status IN ('Placed', 'Preparing', 'Out for Delivery')`);
    const rest = await dbGet(`SELECT COUNT(*) AS total_restaurants FROM restaurants`);
    const users = await dbGet(`SELECT COUNT(*) AS total_users FROM users WHERE role = 'customer'`);
    res.json({
      revenue: rev.revenue,
      total_orders: rev.total_orders,
      active_orders: active.active_orders,
      total_restaurants: rest.total_restaurants,
      total_users: users.total_users
    });
  } catch {
    res.status(500).json({ error: 'Stats load nahi ho paaye' });
  }
});

app.post('/api/admin/restaurants', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { name, cuisine, address, delivery_time, image_url } = req.body;
    const result = await dbRun(
      `INSERT INTO restaurants (name, cuisine, address, delivery_time, image_url) VALUES (?, ?, ?, ?, ?)`,
      [name, cuisine, address, delivery_time || '30 mins', image_url || 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=600']
    );
    res.status(201).json({ id: result.id, message: 'Restaurant add ho gaya' });
  } catch {
    res.status(400).json({ error: 'Restaurant add nahi ho paaya' });
  }
});

app.patch('/api/admin/restaurants/:id/toggle', authMiddleware, adminMiddleware, async (req, res) => {
  await dbRun(`UPDATE restaurants SET is_open = CASE WHEN is_open = 1 THEN 0 ELSE 1 END WHERE id = ?`, [req.params.id]);
  res.json({ message: 'Restaurant status update ho gaya' });
});

app.post('/api/admin/menu', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { restaurant_id, name, price, category, is_veg, image_url } = req.body;
    const result = await dbRun(
      `INSERT INTO menu_items (restaurant_id, name, price, category, is_veg, image_url) VALUES (?, ?, ?, ?, ?, ?)`,
      [restaurant_id, name, price, category || 'Main Course', is_veg ? 1 : 0, image_url || '']
    );
    res.status(201).json({ id: result.id, message: 'Dish add ho gayi' });
  } catch {
    res.status(400).json({ error: 'Dish add nahi ho paayi' });
  }
});

app.delete('/api/admin/menu/:id', authMiddleware, adminMiddleware, async (req, res) => {
  await dbRun(`DELETE FROM menu_items WHERE id = ?`, [req.params.id]);
  res.json({ message: 'Dish delete ho gayi' });
});

app.get('/api/admin/orders', authMiddleware, adminMiddleware, async (req, res) => {
  const orders = await dbAll(
    `SELECT o.*, r.name AS restaurant_name
     FROM orders o
     JOIN restaurants r ON o.restaurant_id = r.id
     ORDER BY o.created_at DESC`
  );
  res.json(orders.map(o => ({ ...o, items: JSON.parse(o.items_json) })));
});

app.patch('/api/admin/orders/:id/status', authMiddleware, adminMiddleware, async (req, res) => {
  const allowed = ['Placed', 'Preparing', 'Out for Delivery', 'Delivered', 'Cancelled'];
  if (!allowed.includes(req.body.status)) return res.status(400).json({ error: 'Invalid order status' });
  await dbRun(`UPDATE orders SET status = ? WHERE id = ?`, [req.body.status, req.params.id]);
  res.json({ message: 'Order status updated' });
});

// ================= ADMIN COUPON ROUTES =================
app.get('/api/admin/coupons', authMiddleware, adminMiddleware, async (req, res) => {
  const coupons = await dbAll(`SELECT * FROM coupons ORDER BY id DESC`);
  res.json(coupons);
});

app.post('/api/admin/coupons', authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const { code, discount_type, discount_value, max_discount, min_order } = req.body;
    if (!code || !discount_value) return res.status(400).json({ error: 'Code aur discount value required hai' });
    const cleanCode = code.trim().toUpperCase();
    const result = await dbRun(
      `INSERT INTO coupons (code, discount_type, discount_value, max_discount, min_order, is_active) VALUES (?, ?, ?, ?, ?, 1)`,
      [cleanCode, discount_type || 'PERCENT', Number(discount_value), Number(max_discount) || 150, Number(min_order) || 0]
    );
    res.status(201).json({ id: result.id, message: `Coupon ${cleanCode} created!` });
  } catch {
    res.status(400).json({ error: 'Yeh coupon code pehle se maujood hai' });
  }
});

app.patch('/api/admin/coupons/:id/toggle', authMiddleware, adminMiddleware, async (req, res) => {
  await dbRun(`UPDATE coupons SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END WHERE id = ?`, [req.params.id]);
  res.json({ message: 'Coupon status updated' });
});

app.delete('/api/admin/coupons/:id', authMiddleware, adminMiddleware, async (req, res) => {
  await dbRun(`DELETE FROM coupons WHERE id = ?`, [req.params.id]);
  res.json({ message: 'Coupon deleted' });
});

initDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Fast Cook Backend running at http://localhost:${PORT}`);
  });
});

// ================= FAST COOK AI CHATBOT API =================

app.post('/api/chat', async (req, res) => {
  try {
    const message = String(req.body.message || '').trim();

    if (!message || message.length > 500) {
      return res.status(400).json({
        error: 'Message required hai (maximum 500 characters)'
      });
    }

    const msg = message.toLowerCase();

    // Greeting
    if (/^(hi|hello|hey|namaste|नमस्ते)\b/i.test(msg)) {
      return res.json({
        reply: 'Hello! Welcome to Fast Cook. Aaj kya khana pasand karenge? 🍕',
        suggestions: ['Show menu', 'Show restaurants', 'Budget food']
      });
    }

    // Restaurant information
    if (
      msg.includes('restaurant') ||
      msg.includes('hotel') ||
      msg.includes('resturant')
    ) {
      const restaurants = await dbAll(
        `SELECT id, name, cuisine, rating, delivery_time
         FROM restaurants
         WHERE is_open = 1
         ORDER BY rating DESC`
      );

      if (!restaurants.length) {
        return res.json({
          reply: 'Abhi koi restaurant available nahi hai.'
        });
      }

      const list = restaurants.map(r =>
        `${r.name} (${r.cuisine}) - Rating ${r.rating}, ${r.delivery_time}`
      );

      return res.json({
        reply: 'Ye restaurants abhi available hain:\n' + list.join('\n')
      });
    }

    // Menu information
    if (
      msg.includes('menu') ||
      msg.includes('food') ||
      msg.includes('dish') ||
      msg.includes('khana') ||
      msg.includes('price')
    ) {
      const items = await dbAll(
        `SELECT name, price, category
         FROM menu_items
         WHERE is_available = 1
         ORDER BY price ASC
         LIMIT 15`
      );

      if (!items.length) {
        return res.json({
          reply: 'Abhi menu mein dishes available nahi hain.'
        });
      }

      return res.json({
        reply: 'Fast Cook ka available menu:\n' +
          items.map(item =>
            `${item.name} - ₹${item.price} (${item.category})`
          ).join('\n')
      });
    }

    // Budget recommendations
    const budgetMatch = msg.match(/(?:under|below|within|budget|₹|rs\.?)\s*(\d+)/i);

    if (budgetMatch) {
      const budget = Number(budgetMatch[1]);

      if (budget > 0 && budget <= 100000) {
        const items = await dbAll(
          `SELECT name, price, category
           FROM menu_items
           WHERE is_available = 1 AND price <= ?
           ORDER BY price ASC
           LIMIT 10`,
          [budget]
        );

        if (!items.length) {
          return res.json({
            reply: `₹${budget} ke andar abhi koi dish nahi mili.`
          });
        }

        return res.json({
          reply: `₹${budget} ke andar ye dishes try kar sakte hain:\n` +
            items.map(item =>
              `${item.name} - ₹${item.price}`
            ).join('\n')
        });
      }
    }

    // Veg food
    if (msg.includes('veg') || msg.includes('vegetarian')) {
      const items = await dbAll(
        `SELECT name, price
         FROM menu_items
         WHERE is_veg = 1 AND is_available = 1
         LIMIT 10`
      );

      return res.json({
        reply: items.length
          ? 'Ye vegetarian dishes available hain:\n' +
            items.map(i => `${i.name} - ₹${i.price}`).join('\n')
          : 'Abhi vegetarian dishes available nahi hain.'
      });
    }

    // Order help
    if (
      msg.includes('order') ||
      msg.includes('delivery') ||
      msg.includes('track')
    ) {
      return res.json({
        reply: 'Order help ke liye login karke My Orders section mein apna order status check karein. Main aapka actual order yahan se change nahi karta.'
      });
    }

    // Greeting / fallback
    res.json({
      reply: 'Main Fast Cook Food Assistant hoon! 😊 Aap mujhse menu, restaurants, veg food aur budget ke andar dishes ke baare mein pooch sakte hain.',
      suggestions: ['Show menu', 'Veg food', 'Restaurants', 'Food under ₹200']
    });

  } catch (error) {
    console.error('Chatbot error:', error);
    res.status(500).json({
      error: 'Chatbot abhi available nahi hai. Please try again.'
    });
  }
});
