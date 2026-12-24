
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import { MongoClient, type Document } from 'mongodb';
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

const app = express();
const PORT: number = Number(process.env.PORT) || 5000;

// CORS Middleware
app.use(
    cors({
        origin: 'http://localhost:3000',
        credentials: true,
    })
);

// MongoDB Credentials
const DB_USER = process.env.DB_USER;
const DB_PASS = process.env.DB_PASS;

if (!DB_USER || !DB_PASS) {
    throw new Error('MongoDB credentials are missing in .env file');
}

// MongoDB Atlas Connection
const client = new MongoClient(
    `mongodb+srv://${encodeURIComponent(DB_USER)}:${encodeURIComponent(DB_PASS)}@cluster0.vznqwwk.mongodb.net/`
);

// Connect to MongoDB
export async function connectToMongoDB(): Promise<MongoClient> {
    try {
        await client.connect();
        console.log('You successfully connected to MongoDB!');
        return client;
    } catch (err: unknown) {
        console.error('MongoDB connection failed:', err);
        process.exit(1);
    }
}

// Initialize Database
const connectedClient = await connectToMongoDB();

const db = connectedClient.db('GreenBasket');

const usersCollection = db.collection<Document>('user');
const productsCollection = db.collection<Product>('products');
const ordersCollection = db.collection<Order>('orders');

// Initialize Better Auth
const auth = createAuth(connectedClient);

// Better Auth Handler
app.all('/api/auth/{*any}', toNodeHandler(auth));

// Body Parser
app.use(express.json());

// Product Routes
app.use('/api/products', createProductRouter(productsCollection));

// Order Routes
app.use('/api/orders', createOrderRouter(ordersCollection, auth));

// Admin Routes
app.use(
    '/api/admin',
    createAdminRouter(
        usersCollection,
        productsCollection,
        ordersCollection,
        auth
    )
);

// Home Route
app.get('/', (_req: Request, res: Response) => {
    res.send('GreenBasket server is running!');
});

// Start Server
app.listen(PORT, () => {
    console.log(`GreenBasket server is running on port ${PORT}`);
});
