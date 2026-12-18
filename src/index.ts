
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import { MongoClient } from 'mongodb';
import 'dotenv/config';

import {
    createProductRouter,
    type Product,
} from './modules/products/product.route.js';

const app = express();
const PORT: number = Number(process.env.PORT) || 5000;

// Middleware
app.use(cors());
app.use(express.json());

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

const destinationCollection = db.collection('destinations');
const productsCollection = db.collection<Product>('products');

// Product Routes
app.use('/api/products', createProductRouter(productsCollection));

// Home Route
app.get('/', (_req: Request, res: Response) => {
    res.send('GreenBasket server is running!');
});

// Start Server
app.listen(PORT, () => {
    console.log(`GreenBasket server is running on port ${PORT}`);
});
