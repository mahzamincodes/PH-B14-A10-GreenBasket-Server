import express, { type Request, type Response } from 'express';
import cors from 'cors';
import { MongoClient, type Document } from 'mongodb';
import Stripe from 'stripe';
import { toNodeHandler } from 'better-auth/node';
import 'dotenv/config';

import { createAuth } from './lib/auth.js';
import {
    createProductRouter,
    type Product,
} from './modules/products/product.route.js';
import {
    createOrderRouter,
    type Order,
} from './modules/orders/order.route.js';
import { createAdminRouter } from './modules/admin/admin.route.js';
import { createManagerRouter } from './modules/manager/manager.route.js';
import { createAIAssistantRouter } from './modules/ai-assistant/ai-assistant.route.js';

const app = express();

const PORT: number = Number(process.env.PORT) || 5000;

const CLIENT_URL =
    process.env.CLIENT_URL || 'http://localhost:3000';

// CORS Configuration
app.use(
    cors({
        origin: [CLIENT_URL, 'http://localhost:3000'],
        credentials: true,
    })
);

// Environment Variables
const DB_USER = process.env.DB_USER;
const DB_PASS = process.env.DB_PASS;
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;

if (!DB_USER || !DB_PASS) {
    throw new Error('MongoDB credentials are missing in .env file');
}

if (!STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY is missing in .env file');
}

// MongoDB Connection
const client = new MongoClient(
    `mongodb://greenbasket_admin:WCAihyp9v5e9kVnu@ac-jnvce7a-shard-00-00.vznqwwk.mongodb.net:27017,ac-jnvce7a-shard-00-01.vznqwwk.mongodb.net:27017,ac-jnvce7a-shard-00-02.vznqwwk.mongodb.net:27017/?ssl=true&replicaSet=atlas-135xtv-shard-0&authSource=admin`
);

// export async function connectToMongoDB(): Promise<MongoClient> {
//     try {
//         await client.connect();
//         console.log('You successfully connected to MongoDB!');
//         return client;
//     } catch (err: unknown) {
//         console.error('MongoDB connection failed:', err);
//         process.exit(1);
//     }
// }

// const connectedClient = await connectToMongoDB();

const db = client.db('GreenBasket');

const usersCollection = db.collection<Document>('user');
const productsCollection = db.collection<Product>('products');
const ordersCollection = db.collection<Order>('orders');
const transactionsCollection = db.collection<Document>('transactions');

// Initialize Auth and Stripe
const auth = createAuth(client);
const stripe = new Stripe(STRIPE_SECRET_KEY);

// Better Auth Handler
app.all('/api/auth/{*any}', toNodeHandler(auth));

// Stripe Webhook: Raw body must be parsed before express.json()
app.use(
    '/api/orders/webhook',
    express.raw({ type: 'application/json' })
);

// JSON Body Parser
app.use(express.json());

// Product Routes
app.use('/api/products', createProductRouter(productsCollection));

// Order Routes
app.use(
    '/api/orders',
    createOrderRouter(
        ordersCollection,
        productsCollection,
        transactionsCollection,
        auth,
        stripe
    )
);

// Admin Routes
app.use(
    '/api/admin',
    createAdminRouter(
        usersCollection,
        productsCollection,
        ordersCollection,
        transactionsCollection,
        auth
    )
);

// Store Manager Routes
app.use(
    '/api/manager',
    createManagerRouter(
        usersCollection,
        productsCollection,
        ordersCollection,
        auth
    )
);

// AI Assistant Routes
app.use(
    '/api/ai-assistant',
    createAIAssistantRouter(productsCollection)
);

// Home Route
app.get('/', (_req: Request, res: Response) => {
    res.send('GreenBasket server is running!');
});

// Start Server
app.listen(PORT, () => {
    console.log(`GreenBasket server is running on port ${PORT}`);
});

export default app;