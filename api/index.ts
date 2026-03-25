import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import os from "os";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import admin from "firebase-admin";
import { getFirestore } from "firebase-admin/firestore";

// Load environment variables immediately
dotenv.config();

console.log('>>> api/index.ts is loading...');

const app = express();
const PORT = 3000;

let viteReady = false;

// Start listening immediately to satisfy AI Studio's port check
if (!process.env.VERCEL) {
  try {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`>>> Server listening on port ${PORT}`);
    });
  } catch (err) {
    console.error('>>> Critical: Failed to listen on port 3000:', err);
  }
}

// Loading middleware to provide feedback while Vite is starting
app.use((req, res, next) => {
  if (!viteReady && !req.url.startsWith('/api') && process.env.NODE_ENV !== 'production') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`
      <html>
        <head>
          <title>Coffee King's - Đang khởi động</title>
          <style>
            body { font-family: sans-serif; display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; margin: 0; background: #f8fafc; color: #1e293b; }
            .loader { border: 4px solid #e2e8f0; border-top: 4px solid #6366f1; border-radius: 50%; width: 40px; height: 40px; animation: spin 1s linear infinite; margin-bottom: 20px; }
            @keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }
            h1 { font-size: 1.5rem; margin-bottom: 10px; }
            p { color: #64748b; }
          </style>
          <script>setTimeout(() => location.reload(), 3000)</script>
        </head>
        <body>
          <div class="loader"></div>
          <h1>Hệ thống đang khởi động...</h1>
          <p>Vui lòng chờ trong giây lát, ứng dụng sẽ tự động tải lại.</p>
        </body>
      </html>
    `);
    return;
  }
  next();
});

app.get('/api/health', (req, res) => res.json({ status: 'ok', viteReady }));

dotenv.config();

// Initialize Firebase Admin
const firebaseConfigPath = path.join(process.cwd(), 'firebase-applet-config.json');
let firebaseConfig: any = {};
try {
  if (fs.existsSync(firebaseConfigPath)) {
    firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));
    console.log('>>> Loaded Firebase Config Project ID:', firebaseConfig.projectId);
    console.log('>>> Firestore Database ID from config:', firebaseConfig.firestoreDatabaseId || '(default)');
  } else {
    console.warn('>>> firebase-applet-config.json not found at:', firebaseConfigPath);
  }
} catch (e) {
  console.error('>>> Failed to parse firebase-applet-config.json:', e);
}

if (!admin.apps.length) {
  try {
    const serviceAccountStr = process.env.FIREBASE_SERVICE_ACCOUNT;
    console.log('>>> FIREBASE_SERVICE_ACCOUNT env var present:', !!serviceAccountStr);
    
    let serviceAccount = null;
    if (serviceAccountStr) {
      try {
        serviceAccount = JSON.parse(serviceAccountStr);
        console.log('>>> Successfully parsed FIREBASE_SERVICE_ACCOUNT');
      } catch (e) {
        console.error(">>> Failed to parse FIREBASE_SERVICE_ACCOUNT env var:", e);
      }
    }

    if (serviceAccount) {
      // Fix for Vercel environment variables stripping \n
      if (serviceAccount.private_key) {
        serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
      }
      console.log('>>> Initializing Firebase Admin with Service Account for project:', serviceAccount.project_id || firebaseConfig.projectId);
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        projectId: serviceAccount.project_id || firebaseConfig.projectId
      });
      console.log('>>> Firebase Admin initialized with Service Account');
    } else {
      console.log('>>> Falling back to default initialization (ADC/Project ID):', firebaseConfig.projectId);
      admin.initializeApp({
        projectId: firebaseConfig.projectId
      });
      console.log('>>> Firebase Admin initialized with Project ID fallback');
    }
  } catch (error: any) {
    console.error(">>> Firebase Admin initialization error:", error.message);
    if (!admin.apps.length) {
      console.log('>>> Emergency fallback initialization...');
      admin.initializeApp({ projectId: firebaseConfig.projectId });
    }
  }
}

// Use the specific database ID if provided, otherwise use default
let db: any;
try {
  const dbId = firebaseConfig.firestoreDatabaseId;
  console.log('>>> Initializing Firestore. Project ID:', firebaseConfig.projectId, 'Database ID:', dbId || '(default)');
  
  const app = admin.apps.length ? admin.app() : null;
  if (!app) {
    throw new Error('Firebase Admin App not initialized after multiple attempts');
  }

  try {
    if (dbId) {
      console.log(`>>> Attempting to connect to named database: ${dbId}`);
      db = getFirestore(app, dbId);
    } else {
      console.log('>>> Attempting to connect to (default) database');
      db = getFirestore(app);
    }
  } catch (innerError: any) {
    console.error('>>> Failed to get Firestore with specific ID, falling back to default:', innerError.message);
    db = getFirestore(app);
  }
  
  console.log('>>> Firestore initialized successfully. DB object exists:', !!db);
  
  // Test connection immediately with a timeout
  const testConn = async () => {
    try {
      const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore connection timeout')), 5000));
      const queryPromise = db.collection('health_check').limit(1).get();
      await Promise.race([queryPromise, timeoutPromise]);
      console.log('>>> Firestore connection test: SUCCESS');
    } catch (err: any) {
      console.error('>>> Firestore connection test: FAILED or TIMEOUT:', err.message);
    }
  };
  testConn();

} catch (dbError: any) {
  console.error('>>> Critical failure in Firestore initialization:', dbError.message);
}

// Seed Menu if empty
async function seedMenuIfEmpty() {
  if (!db) {
    console.warn('>>> Skipping seedMenuIfEmpty: Firestore DB not initialized.');
    return;
  }
  console.log('>>> Starting seedMenuIfEmpty check...');
  try {
    const snapshot = await db.collection('menu').limit(1).get();
    console.log(`>>> Menu check: snapshot.empty = ${snapshot.empty}`);
    if (snapshot.empty) {
      console.log('>>> Menu is empty. Seeding default items...');
      
      let itemsToSeed = [];
      try {
        // @ts-ignore - tsx handles .ts imports
        const { MENU_ITEMS } = await import('../src/constants.ts');
        itemsToSeed = MENU_ITEMS;
        console.log(`>>> Successfully imported ${itemsToSeed.length} items from constants.ts`);
      } catch (importError) {
        console.error('>>> Failed to import MENU_ITEMS from constants.ts, using hardcoded fallback:', importError);
        itemsToSeed = [
          { id: 'cf1', name: 'Cà phê sữa đá', basePrice: 18000, category: 'Coffee', description: 'Cà phê truyền thống', imageUrl: 'https://picsum.photos/seed/cf1/400/400' },
          { id: 'cf2', name: 'Cà phê đen đá', basePrice: 15000, category: 'Coffee', description: 'Cà phê đen nguyên chất', imageUrl: 'https://picsum.photos/seed/cf2/400/400' },
          { id: 'cf3', name: 'Bạc xỉu đá', basePrice: 18000, category: 'Coffee', description: 'Bạc xỉu thơm béo', imageUrl: 'https://picsum.photos/seed/cf3/400/400' },
          { id: 'cf4', name: 'Cà phê muối', basePrice: 25000, category: 'Coffee', description: 'Cà phê muối đặc sản', imageUrl: 'https://picsum.photos/seed/cf4/400/400' },
          { id: 'cf5', name: 'Cà phê trứng', basePrice: 35000, category: 'Coffee', description: 'Cà phê trứng Hà Nội', imageUrl: 'https://picsum.photos/seed/cf5/400/400' },
          { id: 'tr1', name: 'Trà đào cam sả', basePrice: 30000, category: 'Trà', description: 'Trà đào thơm mát', imageUrl: 'https://picsum.photos/seed/tr1/400/400' },
          { id: 'ts1', name: 'Trà sữa trân châu', basePrice: 30000, category: 'Trà sữa', description: 'Trà sữa truyền thống', imageUrl: 'https://picsum.photos/seed/ts1/400/400' },
          { id: 'nd1', name: 'Nước ép cam', basePrice: 22000, category: 'Nước ép', description: 'Nước ép cam tươi', imageUrl: 'https://picsum.photos/seed/nd1/400/400' }
        ];
      }

      const batch = db.batch();
      for (const item of itemsToSeed) {
        const { id, ...itemData } = item;
        // Use the ID from the item if it exists, otherwise generate one
        const docRef = id ? db.collection('menu').doc(id) : db.collection('menu').doc();
        batch.set(docRef, { ...itemData, id: id || docRef.id });
      }
      await batch.commit();
      console.log('>>> Menu seeded successfully.');
    } else {
      console.log('>>> Menu already has data, skipping seeding.');
    }
  } catch (error) {
    console.error('>>> Error in seedMenuIfEmpty:', error);
  }
}

// Cloudinary Configuration
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const upload = multer({ storage: multer.memoryStorage() });

function getLanIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]!) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

process.on('uncaughtException', (err) => {
  console.error('>>> Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('>>> Unhandled Rejection at:', promise, 'reason:', reason);
});

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Request Logger
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
  next();
});

// API Routes
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString(), viteReady });
});

app.get("/api/config", (req, res) => {
  const publicUrl = process.env.APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null);
  res.json({
    lanIp: getLanIp(),
    port: PORT,
    publicUrl
  });
});

// Upload Image Route
app.post("/api/upload-image", upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    // Upload to Cloudinary
    const b64 = Buffer.from(req.file.buffer).toString("base64");
    let dataURI = "data:" + req.file.mimetype + ";base64," + b64;
    
    const result = await cloudinary.uploader.upload(dataURI, {
      folder: 'menu_items',
    });

    res.json({ success: true, url: result.secure_url });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Failed to upload image' });
  }
});

// Get Menu Items from Firestore
app.get("/api/menu", async (req, res) => {
  console.log('>>> API: Received request for /api/menu');
  if (!db) {
    console.error('>>> API: Firestore not initialized when /api/menu requested');
    return res.status(503).json({ error: 'Firestore not initialized. Please check server logs.' });
  }
  try {
    const dbName = firebaseConfig.firestoreDatabaseId || '(default)';
    console.log(`>>> API: Fetching menu items from database: ${dbName}`);
    
    // Add a timeout to the Firestore get() call
    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore fetch timeout')), 8000));
    const fetchPromise = db.collection('menu').get();
    
    const snapshot: any = await Promise.race([fetchPromise, timeoutPromise]);
    console.log(`>>> API: Snapshot received, size: ${snapshot.size}`);
    
    // Auto-seed if empty
    if (snapshot.empty) {
      console.log('>>> API: Menu is empty on request. Seeding...');
      try {
        await seedMenuIfEmpty();
        const newSnapshot = await db.collection('menu').get();
        console.log(`>>> API: Snapshot size after seeding: ${newSnapshot.size}`);
        
        const menuItems = newSnapshot.docs.map((doc: any) => ({
          id: doc.id,
          ...doc.data()
        }));
        return res.json(menuItems);
      } catch (seedError: any) {
        console.error('>>> API: Seeding failed during request:', seedError.message);
        // Continue with empty list if seeding fails
        return res.json([]);
      }
    }
    
    const menuItems = snapshot.docs.map((doc: any) => ({
      id: doc.id,
      ...doc.data()
    }));
    
    console.log(`>>> API: Returning ${menuItems.length} menu items`);
    res.json(menuItems);
  } catch (error: any) {
    console.error('>>> API: Fetch menu error:', error.message);
    res.status(500).json({ 
      error: 'Failed to fetch menu',
      details: error.message
    });
  }
});

// Update/Add Menu Item in Firestore
app.post("/api/menu/update", async (req, res) => {
  if (!db) {
    console.error('>>> Firestore not initialized when calling /api/menu/update');
    return res.status(503).json({ error: 'Firestore not initialized. Please check server logs.' });
  }
  try {
    // Log only essential info to avoid large JSON stringify
    const { id, name, basePrice, category, imageUrl, description } = req.body;
    console.log(`>>> /api/menu/update called for item: ${name || id || 'new'}`);
    
    // Filter out undefined values to avoid Firestore errors
    const itemData: any = {};
    if (name !== undefined) itemData.name = name;
    if (basePrice !== undefined) {
      const price = Number(basePrice);
      itemData.basePrice = isNaN(price) ? 30000 : price;
    }
    if (category !== undefined) itemData.category = category;
    if (imageUrl !== undefined) itemData.imageUrl = imageUrl;
    if (description !== undefined) itemData.description = description;
    
    let itemId = id;
    
    // Add a timeout to Firestore operation
    const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Firestore update timeout')), 15000));
    
    const firestoreOp = async () => {
      if (!itemId) {
        console.log('>>> Adding new menu item...');
        const docRef = await db.collection('menu').add(itemData);
        return docRef.id;
      } else {
        console.log(`>>> Updating existing menu item: ${itemId}`);
        await db.collection('menu').doc(itemId).set(itemData, { merge: true });
        return itemId;
      }
    };

    itemId = await Promise.race([firestoreOp(), timeoutPromise]);
    console.log(`>>> Firestore operation successful for ID: ${itemId}`);

    res.json({ success: true, item: { id: itemId, ...itemData } });
  } catch (error: any) {
    console.error('>>> Update menu error details:', error);
    res.status(500).json({ 
      error: 'Failed to update menu',
      details: error.message,
      code: error.code
    });
  }
});

// Delete Menu Item from Firestore
app.post("/api/menu/delete", async (req, res) => {
  if (!db) {
    return res.status(503).json({ error: 'Firestore not initialized. Please check server logs.' });
  }
  try {
    const { id } = req.body;
    await db.collection('menu').doc(id).delete();
    res.json({ success: true });
  } catch (error) {
    console.error('Delete menu error:', error);
    res.status(500).json({ error: 'Failed to delete item' });
  }
});

// Catch-all for unknown API routes
app.all("/api/*", (req, res) => {
  console.warn(`API route not found: ${req.method} ${req.url}`);
  res.status(404).json({ error: `API route not found: ${req.method} ${req.url}` });
});

app.get("/api/debug/firestore", async (req, res) => {
  try {
    if (!db) {
      return res.status(503).json({ error: 'Firestore not initialized' });
    }
    
    const collections = await db.listCollections();
    const collectionNames = collections.map((c: any) => c.id);
    
    const menuSnapshot = await db.collection('menu').get();
    const menuCount = menuSnapshot.size;
    
    res.json({
      databaseId: firebaseConfig.firestoreDatabaseId || '(default)',
      projectId: firebaseConfig.projectId,
      collections: collectionNames,
      menuCount,
      adminApps: admin.apps.length,
      nodeEnv: process.env.NODE_ENV,
      timestamp: new Date().toISOString()
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

async function startServer() {
  console.log('>>> Server starting initialization...');
  
  if (process.env.VERCEL) {
    console.log('>>> Vercel detected, skipping initialization.');
    return;
  }

  const distPath = path.join(process.cwd(), 'dist');
  const hasDist = fs.existsSync(distPath);

  // In AI Studio dev environment, always prefer Vite middleware
  if (process.env.NODE_ENV !== "production" || !hasDist) {
    try {
      console.log('>>> Initializing Vite middleware...');
      const vite = await createViteServer({
        server: { 
          middlewareMode: true,
          hmr: false 
        },
        appType: "spa",
      });
      app.use(vite.middlewares);
      viteReady = true;
      console.log('>>> Vite middleware ready.');
    } catch (viteError) {
      console.error('>>> Failed to setup Vite middleware:', viteError);
    }
  } else {
    console.log('>>> Serving static files from dist.');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
    viteReady = true;
  }

  seedMenuIfEmpty().catch(err => console.error('>>> Background seeding failed:', err));
}

startServer();

export default app;
