
import { Router } from 'express';
import type { Collection, Document } from 'mongodb';
import type { createAuth } from '../../lib/auth.js';

export interface Order extends Document {
    customerId: string;
    orderNumber: string;
    status: 'PENDING' | 'PROCESSING' | 'DELIVERED' | 'CANCELLED';
    totalAmount: number;
    createdAt: Date;
}

export const createOrderRouter = (
    ordersCollection: Collection<Order>,
    auth: ReturnType<typeof createAuth>
) => {
    const router = Router();

    // Customer Dashboard
    router.get('/customer/dashboard', async (req, res) => {
        try {
            const headers = new Headers();

            for (const [key, value] of Object.entries(req.headers)) {
                if (value === undefined) continue;

                headers.set(
                    key,
                    Array.isArray(value) ? value.join(', ') : value
                );
            }

            const session = await auth.api.getSession({ headers });

            if (!session) {
                res.status(401).json({
                    success: false,
                    message: 'Unauthorized',
                });
                return;
            }

            if (session.user.accountRole !== 'USER') {
                res.status(403).json({
                    success: false,
                    message: 'Access denied',
                });
                return;
            }

            const customerId = session.user.id;

            const [
                totalOrders,
                pendingOrders,
                completedOrders,
                cancelledOrders,
                recentOrders,
            ] = await Promise.all([
                ordersCollection.countDocuments({ customerId }),

                ordersCollection.countDocuments({
                    customerId,
                    status: { $in: ['PENDING', 'PROCESSING'] },
                }),

                ordersCollection.countDocuments({
                    customerId,
                    status: 'DELIVERED',
                }),

                ordersCollection.countDocuments({
                    customerId,
                    status: 'CANCELLED',
                }),

                ordersCollection
                    .find({ customerId })
                    .sort({ createdAt: -1 })
                    .limit(5)
                    .toArray(),
            ]);

            res.status(200).json({
                success: true,
                data: {
                    stats: {
                        totalOrders,
                        pendingOrders,
                        completedOrders,
                        cancelledOrders,
                    },
                    recentOrders,
                },
            });
        } catch (error) {
            console.error('Customer dashboard error:', error);

            res.status(500).json({
                success: false,
                message: 'Failed to retrieve customer dashboard',
            });
        }
    });

    return router;
};
