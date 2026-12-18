
import { Router } from 'express';
import type { Collection, Document } from 'mongodb';

export interface Product extends Document {
    name: string;
    image: string;
    storeName: string;
    category: string;
    unit: string;
    price: number;
    discount: number;
    stock: number;
    isActive: boolean;
    isFeatured: boolean;
    createdAt?: Date;
}

export const createProductRouter = (
    productsCollection: Collection<Product>
) => {
    const router = Router();

    // Get Product Categories
    router.get('/categories', async (_req, res) => {
        try {
            const categories = await productsCollection
                .aggregate<{
                    _id: string;
                    image: string;
                    productCount: number;
                }>([
                    {
                        $match: {
                            isActive: true,
                            category: {
                                $type: 'string',
                                $ne: '',
                            },
                        },
                    },
                    {
                        $group: {
                            _id: '$category',
                            image: { $first: '$image' },
                            productCount: { $sum: 1 },
                        },
                    },
                    {
                        $sort: { _id: 1 },
                    },
                ])
                .toArray();

            res.status(200).json({
                success: true,
                message: 'Product categories retrieved successfully',
                data: categories.map((category) => ({
                    name: category._id,
                    image: category.image,
                    productCount: category.productCount,
                })),
            });
        } catch (error) {
            console.error('Product categories error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve product categories',
            });
        }
    });

    // Get Featured Products
    router.get('/featured', async (_req, res) => {
        try {
            const products = await productsCollection
                .find({
                    isFeatured: true,
                    isActive: true,
                })
                .sort({ createdAt: -1 })
                .limit(8)
                .toArray();

            res.status(200).json({
                success: true,
                message: 'Featured products retrieved successfully',
                data: products,
            });
        } catch (error) {
            console.error('Featured products error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve featured products',
            });
        }
    });

    return router;
};
