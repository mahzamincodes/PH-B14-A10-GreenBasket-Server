
import { MongoClient, type Document } from 'mongodb';
import 'dotenv/config';

const DB_USER = process.env.DB_USER;
const DB_PASS = process.env.DB_PASS;

if (!DB_USER || !DB_PASS) {
    throw new Error('MongoDB credentials are missing in .env file');
}

const client = new MongoClient(
    `mongodb+srv://${encodeURIComponent(DB_USER)}:${encodeURIComponent(DB_PASS)}@cluster0.vznqwwk.mongodb.net/`
);

const sampleProducts: Document[] = [
    {
        name: 'Fresh Red Apple',
        image: 'https://images.unsplash.com/photo-1560806887-1e4cd0b6cbd6?w=600&q=85',
        storeName: 'Green Valley Store',
        category: 'Fruits',
        unit: '1 kg',
        price: 250,
        discount: 10,
        stock: 30,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Organic Banana',
        image: 'https://images.unsplash.com/photo-1571771894821-ce9b6c11b08e?w=600&q=85',
        storeName: 'Fresh Mart',
        category: 'Fruits',
        unit: '1 dozen',
        price: 120,
        discount: 5,
        stock: 45,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Fresh Broccoli',
        image: 'https://images.unsplash.com/photo-1459411621453-7b03977f4bfc?w=600&q=85',
        storeName: 'Green Valley Store',
        category: 'Vegetables',
        unit: '500 g',
        price: 100,
        discount: 0,
        stock: 20,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Whole Milk',
        image: 'https://images.unsplash.com/photo-1563636619-e9143da7973b?w=600&q=85',
        storeName: 'Daily Needs',
        category: 'Dairy',
        unit: '1 liter',
        price: 90,
        discount: 5,
        stock: 35,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Fresh Brown Eggs',
        image: 'https://images.unsplash.com/photo-1506976785307-8732e854ad03?w=600&q=85',
        storeName: 'Fresh Mart',
        category: 'Dairy',
        unit: '12 pieces',
        price: 160,
        discount: 0,
        stock: 25,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Fresh Tomatoes',
        image: 'https://images.unsplash.com/photo-1546094096-0df4bcaaa337?w=600&q=85',
        storeName: 'Green Valley Store',
        category: 'Vegetables',
        unit: '1 kg',
        price: 80,
        discount: 10,
        stock: 40,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Premium Basmati Rice',
        image: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=600&q=85',
        storeName: 'Daily Needs',
        category: 'Grains',
        unit: '1 kg',
        price: 180,
        discount: 0,
        stock: 50,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Fresh Carrots',
        image: 'https://images.unsplash.com/photo-1445282768818-728615cc910a?w=600&q=85',
        storeName: 'Fresh Mart',
        category: 'Vegetables',
        unit: '1 kg',
        price: 70,
        discount: 5,
        stock: 0,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Fresh Chicken',
        image: 'https://images.unsplash.com/photo-1604503468506-a8da13d82791?w=600&q=85',
        storeName: 'Fresh Mart',
        category: 'Meat',
        unit: '1 kg',
        price: 320,
        discount: 5,
        stock: 20,
        isActive: true,
        isFeatured: true,
    },
    {
        name: 'Whole Wheat Bread',
        image: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=600&q=85',
        storeName: 'Daily Needs',
        category: 'Bakery',
        unit: '1 loaf',
        price: 120,
        discount: 0,
        stock: 25,
        isActive: true,
        isFeatured: true,
    },
];

async function seedProducts() {
    try {
        await client.connect();

        console.log('MongoDB connected successfully!');

        const db = client.db('GreenBasket');
        const productsCollection = db.collection('products');

        // Remove only previously seeded sample products
        await productsCollection.deleteMany({
            isSeeded: true,
        });

        const productsWithMetadata = sampleProducts.map((product) => ({
            ...product,
            isSeeded: true,
            createdAt: new Date(),
            updatedAt: new Date(),
        }));

        const result = await productsCollection.insertMany(
            productsWithMetadata
        );

        console.log(
            `${result.insertedCount} sample products inserted successfully!`
        );
    } catch (error) {
        console.error('Product seeding failed:', error);
        process.exitCode = 1;
    } finally {
        await client.close();
    }
}

seedProducts();
