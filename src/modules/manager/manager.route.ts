
import {
    Router,
    type Request,
    type Response,
    type NextFunction,
} from 'express';
import { ObjectId, type Collection, type Document } from 'mongodb';
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import type { createAuth } from '../../lib/auth.js';
import type { Product } from '../products/product.route.js';
import type { Order } from '../orders/order.route.js';

interface ManagerDashboardUser extends Document {
    assignedStoreName?: string | null;
}

interface StoreOrderStatus {
    storeName: string;
    status:
        | 'PENDING'
        | 'CONFIRMED'
        | 'CANCELLED'
        | 'READY_FOR_DELIVERY'
        | 'OUT_FOR_DELIVERY'
        | 'DELIVERED'
        | 'PROCESSING';
}

const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024,
    },
    fileFilter: (_req, file, callback) => {
        const allowedTypes = [
            'image/jpeg',
            'image/png',
            'image/webp',
        ];

        if (!allowedTypes.includes(file.mimetype)) {
            callback(new Error('Only JPG, PNG and WEBP images are allowed'));
            return;
        }

        callback(null, true);
    },
});

export const createManagerRouter = (
    usersCollection: Collection<Document>,
    productsCollection: Collection<Product>,
    ordersCollection: Collection<Order>,
    auth: ReturnType<typeof createAuth>
) => {
    const router = Router();

    cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET,
    });

    // Authenticate Store Manager and get assigned Store
    const getManagerStore = async (
        req: Request,
        res: Response
    ): Promise<string | null> => {
        const headers = new Headers();

        for (const [key, value] of Object.entries(req.headers)) {
            if (value !== undefined) {
                headers.set(
                    key,
                    Array.isArray(value) ? value.join(', ') : value
                );
            }
        }

        const session = await auth.api.getSession({ headers });

        console.log(
            `[auth:getManagerStore] session=${session ? 'found' : 'missing'}${
                session?.user
                    ? ` userId=${session.user.id} role=${session.user.accountRole}`
                    : ''
            }`
        );

        if (!session?.user) {
            res.status(401).json({
                success: false,
                message: 'Unauthorized',
            });
            return null;
        }

        if (session.user.accountRole !== 'STORE_MANAGER') {
            res.status(403).json({
                success: false,
                message: 'Store Manager access required',
            });
            return null;
        }

        const userId = session.user.id;

        const userFilter = ObjectId.isValid(userId)
            ? {
                  $or: [
                      { _id: new ObjectId(userId) },
                      { id: userId },
                  ],
              }
            : { id: userId };

        const manager = (await usersCollection.findOne(
            userFilter
        )) as ManagerDashboardUser | null;

        if (!manager?.assignedStoreName) {
            res.status(403).json({
                success: false,
                message: 'No store has been assigned to this manager',
            });
            return null;
        }

        return manager.assignedStoreName;
    };

    // Validate image URL
    const isValidImageUrl = (value: unknown): value is string => {
        if (typeof value !== 'string' || !value.trim()) return false;

        try {
            const url = new URL(value);
            return ['http:', 'https:'].includes(url.protocol);
        } catch {
            return false;
        }
    };

    // Upload middleware with readable errors
    const handleImageUpload = (
        req: Request,
        res: Response,
        next: NextFunction
    ) => {
        imageUpload.single('image')(req, res, (error) => {
            if (error) {
                return res.status(400).json({
                    success: false,
                    message:
                        error instanceof multer.MulterError &&
                        error.code === 'LIMIT_FILE_SIZE'
                            ? 'Image size must be 5 MB or less'
                            : error.message,
                });
            }

            next();
        });
    };

    // Upload Product Image to Cloudinary
    router.post(
        '/upload-image',
        handleImageUpload,
        async (req, res) => {
            try {
                const storeName = await getManagerStore(req, res);
                if (!storeName) return;

                if (!req.file) {
                    return res.status(400).json({
                        success: false,
                        message: 'Please select an image',
                    });
                }

                if (
                    !process.env.CLOUDINARY_CLOUD_NAME ||
                    !process.env.CLOUDINARY_API_KEY ||
                    !process.env.CLOUDINARY_API_SECRET
                ) {
                    return res.status(500).json({
                        success: false,
                        message: 'Cloudinary configuration is missing',
                    });
                }

                const folderName = storeName
                    .trim()
                    .replace(/[^a-zA-Z0-9_-]/g, '_');

                const uploadResult = await new Promise<{
                    secure_url: string;
                }>((resolve, reject) => {
                    const stream = cloudinary.uploader.upload_stream(
                        {
                            folder: `greenbasket/${folderName}/products`,
                            resource_type: 'image',
                            transformation: [
                                {
                                    quality: 'auto',
                                    fetch_format: 'auto',
                                },
                            ],
                        },
                        (error, result) => {
                            if (error || !result) {
                                reject(
                                    error ||
                                        new Error('Cloudinary upload failed')
                                );
                                return;
                            }

                            resolve(result);
                        }
                    );

                    stream.end(req.file!.buffer);
                });

                return res.status(200).json({
                    success: true,
                    message: 'Product image uploaded successfully',
                    image: uploadResult.secure_url,
                });
            } catch (error) {
                console.error('Cloudinary upload error:', error);

                return res.status(500).json({
                    success: false,
                    message: 'Failed to upload product image',
                });
            }
        }
    );

    // Store Manager Dashboard
    router.get('/dashboard', async (req, res) => {
        try {
            const storeName = await getManagerStore(req, res);
            if (!storeName) return;

            const [
                totalProducts,
                availableProducts,
                lowStockProducts,
                outOfStockProducts,
                totalOrders,
                pendingOrders,
                completedOrders,
                salesResult,
            ] = await Promise.all([
                productsCollection.countDocuments({ storeName }),

                productsCollection.countDocuments({
                    storeName,
                    stock: { $gt: 5 },
                }),

                productsCollection.countDocuments({
                    storeName,
                    stock: { $gt: 0, $lte: 5 },
                }),

                productsCollection.countDocuments({
                    storeName,
                    stock: { $lte: 0 },
                }),

                ordersCollection.countDocuments({
                    'items.storeName': storeName,
                }),

                // Count only this store's active order statuses.
                // Legacy orders without storeStatuses use overall status.
                ordersCollection.countDocuments({
                    'items.storeName': storeName,
                    $or: [
                        {
                            storeStatuses: {
                                $elemMatch: {
                                    storeName,
                                    status: {
                                        $in: [
                                            'PENDING',
                                            'CONFIRMED',
                                            'READY_FOR_DELIVERY',
                                            'OUT_FOR_DELIVERY',
                                            'PROCESSING',
                                        ],
                                    },
                                },
                            },
                        },
                        {
                            storeStatuses: { $exists: false },
                            status: {
                                $in: [
                                    'PENDING',
                                    'CONFIRMED',
                                    'READY_FOR_DELIVERY',
                                    'OUT_FOR_DELIVERY',
                                    'PROCESSING',
                                ],
                            },
                        },
                    ],
                }),

                // Count only this store's delivered orders.
                // Legacy orders without storeStatuses use overall status.
                ordersCollection.countDocuments({
                    'items.storeName': storeName,
                    $or: [
                        {
                            storeStatuses: {
                                $elemMatch: {
                                    storeName,
                                    status: 'DELIVERED',
                                },
                            },
                        },
                        {
                            storeStatuses: { $exists: false },
                            status: 'DELIVERED',
                        },
                    ],
                }),

                // Calculate sales from this store's paid and delivered items.
                // Legacy orders without storeStatuses use overall status.
                ordersCollection.aggregate([
                    {
                        $match: {
                            'items.storeName': storeName,
                            paymentStatus: 'PAID',
                            $or: [
                                {
                                    storeStatuses: {
                                        $elemMatch: {
                                            storeName,
                                            status: 'DELIVERED',
                                        },
                                    },
                                },
                                {
                                    storeStatuses: { $exists: false },
                                    status: 'DELIVERED',
                                },
                            ],
                        },
                    },
                    { $unwind: '$items' },
                    {
                        $match: {
                            'items.storeName': storeName,
                        },
                    },
                    {
                        $group: {
                            _id: null,
                            totalSales: {
                                $sum: {
                                    $ifNull: [
                                        '$items.subtotal',
                                        {
                                            $multiply: [
                                                '$items.unitPrice',
                                                '$items.quantity',
                                            ],
                                        },
                                    ],
                                },
                            },
                        },
                    },
                ]).toArray(),
            ]);

            return res.status(200).json({
                storeName,
                totalProducts,
                availableProducts,
                lowStockProducts,
                outOfStockProducts,
                totalOrders,
                pendingOrders,
                completedOrders,
                totalSales: salesResult[0]?.totalSales ?? 0,
            });
        } catch (error) {
            console.error('Manager dashboard error:', error);

            return res.status(500).json({
                success: false,
                message: 'Failed to load manager dashboard',
            });
        }
    });

    // Get Products belonging to the assigned Store
    router.get('/my-store', async (req, res) => {
        try {
            const storeName = await getManagerStore(req, res);
            if (!storeName) return;

            const products = await productsCollection
                .find({ storeName })
                .sort({ createdAt: -1 })
                .toArray();

            return res.status(200).json({
                success: true,
                message: 'Store products retrieved successfully',
                storeName,
                data: products,
            });
        } catch (error) {
            console.error('Manager store products error:', error);

            return res.status(500).json({
                success: false,
                message: 'Failed to retrieve store products',
            });
        }
    });

    // Add Product to the assigned Store
    router.post('/my-store', async (req, res) => {
        try {
            const storeName = await getManagerStore(req, res);
            if (!storeName) return;

            const {
                name,
                image,
                description = '',
                category,
                unit,
                price,
                discount = 0,
                stock,
            } = req.body;

            if (
                typeof name !== 'string' ||
                !name.trim() ||
                !isValidImageUrl(image) ||
                typeof category !== 'string' ||
                !category.trim() ||
                typeof unit !== 'string' ||
                !unit.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Please provide valid product information',
                });
            }

            if (
                typeof description !== 'string' ||
                typeof price !== 'number' ||
                !Number.isFinite(price) ||
                price <= 0 ||
                typeof discount !== 'number' ||
                !Number.isFinite(discount) ||
                discount < 0 ||
                discount > 100 ||
                typeof stock !== 'number' ||
                !Number.isInteger(stock) ||
                stock < 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Please provide valid price, discount and stock',
                });
            }

            const newProduct = {
                name: name.trim(),
                image,
                description: description.trim(),
                storeName,
                category: category.trim(),
                unit: unit.trim(),
                price,
                discount,
                stock,
                isActive: true,
                isFeatured: false,
                createdAt: new Date(),
            };

            const result = await productsCollection.insertOne(
                newProduct as Product
            );

            const createdProduct = await productsCollection.findOne({
                _id: result.insertedId,
            });

            return res.status(201).json({
                success: true,
                message: 'Product added successfully',
                data: createdProduct,
            });
        } catch (error) {
            console.error('Manager product creation error:', error);

            return res.status(500).json({
                success: false,
                message: 'Failed to add product',
            });
        }
    });

    // Update or Reactivate a Product
    router.patch('/my-store/:productId', async (req, res) => {
        try {
            const storeName = await getManagerStore(req, res);
            if (!storeName) return;

            const { productId } = req.params;

            if (!ObjectId.isValid(productId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid product ID',
                });
            }

            const allowedFields = [
                'name',
                'image',
                'description',
                'category',
                'unit',
                'price',
                'discount',
                'stock',
                'isActive',
            ];

            const updates: Record<string, unknown> = {};

            for (const field of allowedFields) {
                if (req.body[field] !== undefined) {
                    updates[field] = req.body[field];
                }
            }

            if (Object.keys(updates).length === 0) {
                return res.status(400).json({
                    success: false,
                    message: 'No valid product information provided',
                });
            }

            if (
                updates.name !== undefined &&
                (typeof updates.name !== 'string' ||
                    !updates.name.trim())
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Valid product name is required',
                });
            }

            if (
                updates.image !== undefined &&
                !isValidImageUrl(updates.image)
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'A valid HTTP or HTTPS image URL is required',
                });
            }

            if (
                updates.description !== undefined &&
                typeof updates.description !== 'string'
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid product description',
                });
            }

            if (
                updates.category !== undefined &&
                (typeof updates.category !== 'string' ||
                    !updates.category.trim())
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Valid product category is required',
                });
            }

            if (
                updates.unit !== undefined &&
                (typeof updates.unit !== 'string' ||
                    !updates.unit.trim())
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Valid product unit is required',
                });
            }

            if (
                updates.price !== undefined &&
                (typeof updates.price !== 'number' ||
                    !Number.isFinite(updates.price) ||
                    updates.price <= 0)
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Price must be greater than zero',
                });
            }

            if (
                updates.discount !== undefined &&
                (typeof updates.discount !== 'number' ||
                    !Number.isFinite(updates.discount) ||
                    updates.discount < 0 ||
                    updates.discount > 100)
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Discount must be between 0 and 100',
                });
            }

            if (
                updates.stock !== undefined &&
                (typeof updates.stock !== 'number' ||
                    !Number.isInteger(updates.stock) ||
                    updates.stock < 0)
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Stock must be a non-negative integer',
                });
            }

            if (
                updates.isActive !== undefined &&
                typeof updates.isActive !== 'boolean'
            ) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid product status',
                });
            }

            if (typeof updates.name === 'string') {
                updates.name = updates.name.trim();
            }

            if (typeof updates.description === 'string') {
                updates.description = updates.description.trim();
            }

            if (typeof updates.category === 'string') {
                updates.category = updates.category.trim();
            }

            if (typeof updates.unit === 'string') {
                updates.unit = updates.unit.trim();
            }

            const result = await productsCollection.updateOne(
                {
                    _id: new ObjectId(productId),
                    storeName,
                },
                {
                    $set: updates,
                }
            );

            if (result.matchedCount === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Product not found in your assigned store',
                });
            }

            const updatedProduct = await productsCollection.findOne({
                _id: new ObjectId(productId),
                storeName,
            });

            return res.status(200).json({
                success: true,
                message: 'Product updated successfully',
                data: updatedProduct,
            });
        } catch (error) {
            console.error('Manager product update error:', error);

            return res.status(500).json({
                success: false,
                message: 'Failed to update product',
            });
        }
    });

    // Soft Remove Product (preserves Order history)
    router.delete('/my-store/:productId', async (req, res) => {
        try {
            const storeName = await getManagerStore(req, res);
            if (!storeName) return;

            const { productId } = req.params;

            if (!ObjectId.isValid(productId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid product ID',
                });
            }

            const result = await productsCollection.updateOne(
                {
                    _id: new ObjectId(productId),
                    storeName,
                    isActive: true,
                },
                {
                    $set: {
                        isActive: false,
                    },
                }
            );

            if (result.modifiedCount === 0) {
                return res.status(404).json({
                    success: false,
                    message:
                        'Active product not found in your assigned store',
                });
            }

            return res.status(200).json({
                success: true,
                message: 'Product removed from your store successfully',
            });
        } catch (error) {
            console.error('Manager product delete error:', error);

            return res.status(500).json({
                success: false,
                message: 'Failed to remove product',
            });
        }
    });

    // Get Orders belonging to the assigned Store
    router.get('/orders', async (req, res) => {
        try {
            const storeName = await getManagerStore(req, res);
            if (!storeName) return;

            const orders = await ordersCollection
                .find({
                    'items.storeName': storeName,
                })
                .sort({ createdAt: -1 })
                .toArray();

            const managerOrders = orders.map((order) => {
                const storeItems = order.items.filter(
                    (item) => item.storeName === storeName
                );

                const storeNames = [
                    ...new Set(order.items.map((item) => item.storeName)),
                ];

                const storeStatuses =
                    order.storeStatuses ??
                    storeNames.map((name) => ({
                        storeName: name,
                        status: order.status,
                    }));

                const currentStoreStatus =
                    storeStatuses.find(
                        (item) => item.storeName === storeName
                    )?.status ?? order.status;

                const updatableStoreStatuses = [
                    'PENDING',
                    'CONFIRMED',
                    'READY_FOR_DELIVERY',
                    'OUT_FOR_DELIVERY',
                    'PROCESSING',
                ];

                return {
                    _id: order._id,
                    orderNumber: order.orderNumber,
                    customerEmail: order.customerEmail,
                    deliveryInfo: order.deliveryInfo,
                    status: currentStoreStatus,
                    overallStatus: order.status,
                    paymentStatus: order.paymentStatus,
                    paymentMethod: order.paymentMethod,
                    totalAmount: order.totalAmount,
                    createdAt: order.createdAt,
                    items: storeItems,
                    storeSubtotal: storeItems.reduce(
                        (total, item) => total + item.subtotal,
                        0
                    ),
                    canUpdateStatus:
                        order.paymentStatus === 'PAID' &&
                        order.status !== 'CANCELLED' &&
                        order.status !== 'DELIVERED' &&
                        updatableStoreStatuses.includes(currentStoreStatus),
                    isSingleStoreOrder: storeNames.length === 1,
                };
            });

            return res.status(200).json({
                success: true,
                storeName,
                data: managerOrders,
            });
        } catch (error) {
            console.error('Manager orders error:', error);

            return res.status(500).json({
                success: false,
                message: 'Failed to retrieve store orders',
            });
        }
    });

    // Update only the assigned Store's Order Status
    router.patch('/orders/:orderId/status', async (req, res) => {
        try {
            const storeName = await getManagerStore(req, res);
            if (!storeName) return;

            const { orderId } = req.params;
            const { status } = req.body;

            if (!ObjectId.isValid(orderId)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid order ID',
                });
            }

            type OrderStoreStatus =
                | 'PENDING'
                | 'CONFIRMED'
                | 'CANCELLED'
                | 'READY_FOR_DELIVERY'
                | 'OUT_FOR_DELIVERY'
                | 'DELIVERED'
                | 'PROCESSING';

            const allowedStoreStatuses: OrderStoreStatus[] = [
                'PENDING',
                'CONFIRMED',
                'CANCELLED',
                'READY_FOR_DELIVERY',
                'OUT_FOR_DELIVERY',
                'DELIVERED',
                'PROCESSING',
            ];

            if (!allowedStoreStatuses.includes(status as OrderStoreStatus)) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid order status',
                });
            }

            const order = await ordersCollection.findOne({
                _id: new ObjectId(orderId),
                'items.storeName': storeName,
            });

            if (!order) {
                return res.status(404).json({
                    success: false,
                    message: 'Order not found in your assigned store',
                });
            }

            if (order.paymentStatus !== 'PAID') {
                return res.status(409).json({
                    success: false,
                    message: 'Only paid orders can be processed',
                });
            }

            if (order.status === 'CANCELLED') {
                return res.status(409).json({
                    success: false,
                    message: 'Cancelled orders cannot be processed',
                });
            }

            const storeNames = [
                ...new Set(order.items.map((item) => item.storeName)),
            ];

            const storeStatuses: StoreOrderStatus[] =
                order.storeStatuses ??
                storeNames.map((name) => ({
                    storeName: name,
                    status: order.status as StoreOrderStatus['status'],
                }));

            const currentStoreStatus = storeStatuses.find(
                (item) => item.storeName === storeName
            );

            if (!currentStoreStatus) {
                return res.status(404).json({
                    success: false,
                    message: 'Store status not found',
                });
            }

            const currentStatus = currentStoreStatus.status;

            if (currentStatus === 'DELIVERED' || currentStatus === 'CANCELLED') {
                return res.status(409).json({
                    success: false,
                    message: 'This order status cannot be changed',
                });
            }

            const validTransitions: Record<OrderStoreStatus, OrderStoreStatus[]> =
                {
                    PENDING: ['CONFIRMED', 'CANCELLED'],
                    CONFIRMED: ['READY_FOR_DELIVERY', 'CANCELLED'],
                    READY_FOR_DELIVERY: ['OUT_FOR_DELIVERY'],
                    OUT_FOR_DELIVERY: ['DELIVERED'],
                    DELIVERED: [],
                    CANCELLED: [],
                    PROCESSING: ['READY_FOR_DELIVERY'],
                };

            if (!validTransitions[currentStatus].includes(status as OrderStoreStatus)) {
                return res.status(409).json({
                    success: false,
                    message: 'This order status transition is not allowed',
                });
            }

            const updatedStoreStatuses = storeStatuses.map((item) =>
                item.storeName === storeName
                    ? {
                          ...item,
                          status: status as StoreOrderStatus['status'],
                      }
                    : item
            );

            const activeStoreStatuses = updatedStoreStatuses.filter(
                (item) => item.status !== 'CANCELLED'
            );

            let overallStatus: OrderStoreStatus;

            if (activeStoreStatuses.length === 0) {
                overallStatus = 'CANCELLED';
            } else if (
                activeStoreStatuses.every(
                    (item) => item.status === 'DELIVERED'
                )
            ) {
                overallStatus = 'DELIVERED';
            } else if (
                activeStoreStatuses.some(
                    (item) => item.status === 'OUT_FOR_DELIVERY'
                )
            ) {
                overallStatus = 'OUT_FOR_DELIVERY';
            } else if (
                activeStoreStatuses.some(
                    (item) => item.status === 'READY_FOR_DELIVERY'
                )
            ) {
                overallStatus = 'READY_FOR_DELIVERY';
            } else if (
                activeStoreStatuses.some(
                    (item) => item.status === 'CONFIRMED'
                )
            ) {
                overallStatus = 'CONFIRMED';
            } else {
                overallStatus = 'PENDING';
            }

            const statusFilter = order.storeStatuses
                ? { storeStatuses: order.storeStatuses }
                : { storeStatuses: { $exists: false } };

            const result = await ordersCollection.updateOne(
                {
                    _id: order._id,
                    paymentStatus: 'PAID',
                    status: order.status,
                    ...statusFilter,
                },
                {
                    $set: {
                        storeStatuses: updatedStoreStatuses,
                        status: overallStatus,
                    },
                }
            );

            if (result.modifiedCount !== 1) {
                return res.status(409).json({
                    success: false,
                    message:
                        'Order status has changed. Please refresh and try again.',
                });
            }

            return res.status(200).json({
                success: true,
                message: `Your store order marked as ${status}`,
                storeStatus: status,
                overallStatus,
            });
        } catch (error) {
            console.error('Manager order status update error:', error);

            return res.status(500).json({
                success: false,
                message: 'Failed to update order status',
            });
        }
    });

    return router;
};
