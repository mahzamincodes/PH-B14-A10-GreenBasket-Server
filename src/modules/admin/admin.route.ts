
import { Router } from 'express';
import { ObjectId } from 'mongodb';
import type { Collection, Document } from 'mongodb';
import type { createAuth } from '../../lib/auth.js';
import type { Product } from '../products/product.route.js';
import type { Order } from '../orders/order.route.js';

type PaymentStatus = 'PAID' | 'PENDING' | 'FAILED' | 'EXPIRED';

export const createAdminRouter = (
    usersCollection: Collection<Document>,
    productsCollection: Collection<Product>,
    ordersCollection: Collection<Order>,
    transactionsCollection: Collection<Document>,
    auth: ReturnType<typeof createAuth>
) => {
    const router = Router();

    const getAdminSession = async (
        req: Parameters<Parameters<typeof router.get>[1]>[0]
    ) => {
        const headers = new Headers();

        for (const [key, value] of Object.entries(req.headers)) {
            if (value === undefined) continue;

            headers.set(
                key,
                Array.isArray(value) ? value.join(', ') : value
            );
        }

        const session = await auth.api.getSession({ headers });

        console.log(
            `[auth:getAdminSession] session=${session ? 'found' : 'missing'}${
                session ? ` userId=${session.user.id} role=${session.user.accountRole}` : ''
            }`
        );

        if (!session) return { session: null, headers };

        if (
            session.user.accountRole !== 'ADMIN' ||
            session.user.role !== 'ADMIN'
        ) {
            return { session: null, headers, forbidden: true };
        }

        return { session, headers };
    };

    // Admin Overview
    router.get('/overview', async (req, res) => {
        try {
            const { session, forbidden } = await getAdminSession(req);

            if (!session) {
                res.status(forbidden ? 403 : 401).json({
                    success: false,
                    message: forbidden
                        ? 'Admin access required'
                        : 'Unauthorized',
                });
                return;
            }

            const [
                totalCustomers,
                totalStoreManagers,
                storeNames,
                totalProducts,
                totalOrders,
                pendingOrders,
                deliveredOrders,
                revenueResult,
            ] = await Promise.all([
                usersCollection.countDocuments({
                    accountRole: 'USER',
                }),

                usersCollection.countDocuments({
                    accountRole: 'STORE_MANAGER',
                }),

                productsCollection.distinct('storeName', {
                    storeName: {
                        $type: 'string',
                        $ne: '',
                    },
                }),

                productsCollection.countDocuments(),

                ordersCollection.countDocuments(),

                ordersCollection.countDocuments({
                    status: 'PENDING',
                }),

                ordersCollection.countDocuments({
                    status: 'DELIVERED',
                }),

                transactionsCollection.aggregate([
                    {
                        $match: {
                            paymentStatus: 'PAID',
                        },
                    },
                    {
                        $group: {
                            _id: null,
                            totalRevenue: {
                                $sum: '$amount',
                            },
                        },
                    },
                ]).toArray(),
            ]);

            const totalRevenue = Number(
                revenueResult[0]?.totalRevenue ?? 0
            );

            res.status(200).json({
                success: true,
                message: 'Admin overview retrieved successfully',
                data: {
                    stats: {
                        totalCustomers,
                        totalStoreManagers,
                        totalStores: storeNames.length,
                        totalProducts,
                        totalOrders,
                        pendingOrders,
                        deliveredOrders,
                        totalRevenue,
                    },
                    availability: {
                        stores: 'Counted from distinct product store names',
                        revenue: 'Calculated from successful PAID transactions',
                    },
                },
            });
        } catch (error) {
            console.error('Admin overview error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve admin overview',
            });
        }
    });

    // Get existing Store names
    router.get('/stores', async (req, res) => {
        try {
            const { session, forbidden } = await getAdminSession(req);

            if (!session) {
                res.status(forbidden ? 403 : 401).json({
                    success: false,
                    message: forbidden
                        ? 'Admin access required'
                        : 'Unauthorized',
                });
                return;
            }

            const storeNames = await productsCollection.distinct(
                'storeName',
                {
                    storeName: {
                        $type: 'string',
                        $ne: '',
                    },
                }
            );

            const stores = storeNames
                .filter(
                    (storeName): storeName is string =>
                        typeof storeName === 'string' &&
                        storeName.trim().length > 0
                )
                .sort((a, b) => a.localeCompare(b));

            res.status(200).json({
                success: true,
                message: 'Stores retrieved successfully',
                data: stores,
            });
        } catch (error) {
            console.error('Admin stores retrieval error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve stores',
            });
        }
    });

    // Get all Store Managers
    router.get('/store-managers', async (req, res) => {
        try {
            const { session, forbidden } = await getAdminSession(req);

            if (!session) {
                res.status(forbidden ? 403 : 401).json({
                    success: false,
                    message: forbidden
                        ? 'Admin access required'
                        : 'Unauthorized',
                });
                return;
            }

            const managers = await usersCollection
                .find(
                    {
                        accountRole: 'STORE_MANAGER',
                    },
                    {
                        projection: {
                            _id: 1,
                            name: 1,
                            email: 1,
                            image: 1,
                            banned: 1,
                            createdAt: 1,
                            assignedStoreName: 1,
                        },
                    }
                )
                .toArray();

            res.status(200).json({
                success: true,
                message: 'Store Managers retrieved successfully',
                data: managers.map((manager) => ({
                    id: manager._id.toString(),
                    name: manager.name,
                    email: manager.email,
                    image: manager.image ?? null,
                    isActive: manager.banned !== true,
                    createdAt: manager.createdAt,
                    assignedStoreName:
                        manager.assignedStoreName ?? null,
                })),
            });
        } catch (error) {
            console.error('Store Managers retrieval error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve Store Managers',
            });
        }
    });

    // Assign or unassign a Store
    router.patch('/store-managers/:id/store', async (req, res) => {
        try {
            const { session, forbidden } = await getAdminSession(req);

            if (!session) {
                res.status(forbidden ? 403 : 401).json({
                    success: false,
                    message: forbidden
                        ? 'Admin access required'
                        : 'Unauthorized',
                });
                return;
            }

            const { id } = req.params;
            const { assignedStoreName } = req.body;

            if (!ObjectId.isValid(id)) {
                res.status(400).json({
                    success: false,
                    message: 'Invalid Store Manager ID',
                });
                return;
            }

            if (
                assignedStoreName !== null &&
                (typeof assignedStoreName !== 'string' ||
                    !assignedStoreName.trim())
            ) {
                res.status(400).json({
                    success: false,
                    message: 'A valid assignedStoreName or null is required',
                });
                return;
            }

            const manager = await usersCollection.findOne({
                _id: new ObjectId(id),
                accountRole: 'STORE_MANAGER',
            });

            if (!manager) {
                res.status(404).json({
                    success: false,
                    message: 'Store Manager not found',
                });
                return;
            }

            if (assignedStoreName === null) {
                await usersCollection.updateOne(
                    {
                        _id: new ObjectId(id),
                        accountRole: 'STORE_MANAGER',
                    },
                    {
                        $unset: {
                            assignedStoreName: '',
                        },
                    }
                );
            } else {
                const storeName = assignedStoreName.trim();

                const existingStore = await productsCollection.findOne({
                    storeName,
                });

                if (!existingStore) {
                    res.status(400).json({
                        success: false,
                        message: 'Selected store does not exist',
                    });
                    return;
                }

                await usersCollection.updateOne(
                    {
                        _id: new ObjectId(id),
                        accountRole: 'STORE_MANAGER',
                    },
                    {
                        $set: {
                            assignedStoreName: storeName,
                        },
                    }
                );
            }

            res.status(200).json({
                success: true,
                message:
                    assignedStoreName === null
                        ? 'Store assignment removed successfully'
                        : 'Store assigned successfully',
                data: {
                    assignedStoreName:
                        assignedStoreName === null
                            ? null
                            : assignedStoreName.trim(),
                },
            });
        } catch (error) {
            console.error('Store assignment error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to update Store assignment',
            });
        }
    });

    // Activate or deactivate a Store Manager
    router.patch('/store-managers/:id/status', async (req, res) => {
        try {
            const { session, headers, forbidden } =
                await getAdminSession(req);

            if (!session) {
                res.status(forbidden ? 403 : 401).json({
                    success: false,
                    message: forbidden
                        ? 'Admin access required'
                        : 'Unauthorized',
                });
                return;
            }

            const { id } = req.params;
            const { isActive } = req.body;

            if (!ObjectId.isValid(id)) {
                res.status(400).json({
                    success: false,
                    message: 'Invalid Store Manager ID',
                });
                return;
            }

            if (typeof isActive !== 'boolean') {
                res.status(400).json({
                    success: false,
                    message: 'isActive must be a boolean value',
                });
                return;
            }

            const manager = await usersCollection.findOne({
                _id: new ObjectId(id),
                accountRole: 'STORE_MANAGER',
            });

            if (!manager) {
                res.status(404).json({
                    success: false,
                    message: 'Store Manager not found',
                });
                return;
            }

            if (isActive) {
                await auth.api.unbanUser({
                    body: {
                        userId: id,
                    },
                    headers,
                });
            } else {
                await auth.api.banUser({
                    body: {
                        userId: id,
                        banReason:
                            'Account deactivated by administrator',
                    },
                    headers,
                });
            }

            res.status(200).json({
                success: true,
                message: `Store Manager ${isActive ? 'activated' : 'deactivated'} successfully`,
            });
        } catch (error) {
            console.error('Store Manager status update error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to update Store Manager status',
            });
        }
    });

    // Manage Transactions
    router.get('/transactions', async (req, res) => {
        try {
            const { session, forbidden } = await getAdminSession(req);

            if (!session) {
                res.status(forbidden ? 403 : 401).json({
                    success: false,
                    message: forbidden
                        ? 'Admin access required'
                        : 'Unauthorized',
                });
                return;
            }

            const requestedStatus =
                typeof req.query.status === 'string'
                    ? req.query.status.toUpperCase()
                    : 'ALL';

            const validStatuses = [
                'ALL',
                'PAID',
                'PENDING',
                'FAILED',
                'EXPIRED',
            ];

            if (!validStatuses.includes(requestedStatus)) {
                res.status(400).json({
                    success: false,
                    message: 'Invalid payment status filter',
                });
                return;
            }

            const query: Document =
                requestedStatus === 'ALL'
                    ? {}
                    : {
                          paymentStatus:
                              requestedStatus as PaymentStatus,
                      };

            const transactionRecords = await transactionsCollection
                .find(query)
                .sort({
                    createdAt: -1,
                })
                .toArray();

            const customerIds = transactionRecords
                .map((transaction) => transaction.customerId)
                .filter(
                    (id): id is string =>
                        typeof id === 'string' &&
                        ObjectId.isValid(id)
                )
                .map((id) => new ObjectId(id));

            const customers = customerIds.length
                ? await usersCollection
                      .find(
                          {
                              _id: {
                                  $in: customerIds,
                              },
                          },
                          {
                              projection: {
                                  name: 1,
                                  email: 1,
                              },
                          }
                      )
                      .toArray()
                : [];

            const customerMap = new Map(
                customers.map((customer) => [
                    customer._id.toString(),
                    customer,
                ])
            );

            const transactions = transactionRecords.map(
                (transaction) => {
                    const customerId =
                        typeof transaction.customerId === 'string'
                            ? transaction.customerId
                            : '';

                    const customer = customerMap.get(customerId);

                    const customerEmail =
                        typeof transaction.customerEmail === 'string'
                            ? transaction.customerEmail
                            : typeof customer?.email === 'string'
                              ? customer.email
                              : '';

                    return {
                        id: transaction._id.toString(),
                        transactionId:
                            transaction.transactionId ?? '',
                        orderNumber: transaction.orderNumber ?? '',
                        customerName:
                            customer?.name ??
                            customerEmail ??
                            'Customer',
                        customerEmail,
                        amount: Number(transaction.amount ?? 0),
                        currency: transaction.currency ?? 'bdt',
                        paymentStatus:
                            transaction.paymentStatus ?? 'PENDING',
                        paymentMethod:
                            transaction.paymentMethod ?? 'STRIPE',
                        createdAt: transaction.createdAt ?? null,
                        paidAt: transaction.paidAt ?? null,
                    };
                }
            );

            res.status(200).json({
                success: true,
                message: 'Transactions retrieved successfully',
                data: transactions,
            });
        } catch (error) {
            console.error('Admin transactions error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve transactions',
            });
        }
    });

    return router;
};
