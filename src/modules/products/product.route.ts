
import { Router } from 'express';
import { ObjectId, type Collection, type Document } from 'mongodb';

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

    // Get All Active Products with Search, Filters and Pagination
    router.get('/', async (req, res) => {
        try {
            const search =
                typeof req.query.search === 'string'
                    ? req.query.search.trim()
                    : '';

            const category =
                typeof req.query.category === 'string'
                    ? req.query.category.trim()
                    : '';

            const availability =
                typeof req.query.availability === 'string'
                    ? req.query.availability
                    : 'all';

            const sortBy =
                typeof req.query.sortBy === 'string'
                    ? req.query.sortBy
                    : 'newest';

            const discount =
                typeof req.query.discount === 'string'
                    ? Number(req.query.discount)
                    : undefined;

            const requestedPage = Number(req.query.page) || 1;
            const requestedLimit = Number(req.query.limit) || 12;

            const page = Math.max(1, Math.floor(requestedPage));
            const limit = Math.min(
                50,
                Math.max(1, Math.floor(requestedLimit))
            );

            if (
                !Number.isFinite(requestedPage) ||
                !Number.isFinite(requestedLimit) ||
                (discount !== undefined &&
                    (!Number.isFinite(discount) ||
                        discount < 0 ||
                        discount > 100))
            ) {
                res.status(400).json({
                    success: false,
                    message: 'Invalid pagination or discount parameters',
                });
                return;
            }

            const query: Document = {
                isActive: true,
            };

            // Search by product name, store name or category
            if (search) {
                const escapedSearch = search.replace(
                    /[.*+?^${}()|[\]\\]/g,
                    '\\$&'
                );

                const searchRegex = new RegExp(escapedSearch, 'i');

                query.$or = [
                    { name: searchRegex },
                    { storeName: searchRegex },
                    { category: searchRegex },
                ];
            }

            // Category filter
            if (category && category.toLowerCase() !== 'all') {
                query.category = {
                    $regex: `^${category.replace(
                        /[.*+?^${}()|[\]\\]/g,
                        '\\$&'
                    )}$`,
                    $options: 'i',
                };
            }

            // Stock availability filter
            if (availability === 'available') {
                query.stock = { $gt: 0 };
            } else if (availability === 'out-of-stock') {
                query.stock = { $lte: 0 };
            } else if (availability !== 'all') {
                res.status(400).json({
                    success: false,
                    message: 'Invalid availability filter',
                });
                return;
            }

            // Minimum discount filter
            if (discount !== undefined) {
                query.discount = { $gte: discount };
            }

            // Sorting
            const sortOptions: Record<string, 1 | -1> = {
                newest: -1,
                priceLowToHigh: 1,
                priceHighToLow: -1,
            };

            let sortQuery: Document;

            if (sortBy === 'priceLowToHigh') {
                sortQuery = { price: 1, createdAt: -1 };
            } else if (sortBy === 'priceHighToLow') {
                sortQuery = { price: -1, createdAt: -1 };
            } else if (sortBy === 'newest') {
                sortQuery = { createdAt: sortOptions.newest };
            } else {
                res.status(400).json({
                    success: false,
                    message: 'Invalid sorting option',
                });
                return;
            }

            const skip = (page - 1) * limit;

            const [products, totalProducts] = await Promise.all([
                productsCollection
                    .find(query)
                    .sort(sortQuery)
                    .skip(skip)
                    .limit(limit)
                    .toArray(),

                productsCollection.countDocuments(query),
            ]);

            const totalPages = Math.ceil(totalProducts / limit);

            res.status(200).json({
                success: true,
                message: 'Products retrieved successfully',
                data: products,
                pagination: {
                    currentPage: page,
                    limit,
                    totalProducts,
                    totalPages,
                    hasNextPage: page < totalPages,
                    hasPreviousPage: page > 1,
                },
            });
        } catch (error) {
            console.error('All products error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve products',
            });
        }
    });

    // Get Single Product Details
    router.get('/:id', async (req, res) => {
        try {
            const { id } = req.params;

            if (!ObjectId.isValid(id)) {
                res.status(400).json({
                    success: false,
                    message: 'Invalid product ID',
                });
                return;
            }

            const product = await productsCollection.findOne({
                _id: new ObjectId(id),
                isActive: true,
            });

            if (!product) {
                res.status(404).json({
                    success: false,
                    message: 'Product not found',
                });
                return;
            }

            res.status(200).json({
                success: true,
                message: 'Product details retrieved successfully',
                data: product,
            });
        } catch (error) {
            console.error('Product details error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve product details',
            });
        }
    });

    return router;
};
