
import { Router, type Request, type Response } from 'express';
import type { Collection, Document } from 'mongodb';
import { ObjectId } from 'mongodb';
import Stripe from 'stripe';
import type { createAuth } from '../../lib/auth.js';
import type { Product } from '../products/product.route.js';

const DELIVERY_CHARGE = 60;

interface OrderItem {
    productId: string;
    name: string;
    image: string;
    storeName: string;
    category: string;
    unit: string;
    price: number;
    discount: number;
    unitPrice: number;
    quantity: number;
    subtotal: number;
}

interface DeliveryInfo {
    name: string;
    phone: string;
    address: string;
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

type PaymentStatus =
    | 'PENDING'
    | 'PROCESSING'
    | 'PAID'
    | 'FAILED'
    | 'EXPIRED';

export interface Order extends Document {
    customerId: string;
    customerEmail: string;
    orderNumber: string;
    items: OrderItem[];
    deliveryInfo: DeliveryInfo;
    status:
        | 'PENDING'
        | 'CONFIRMED'
        | 'CANCELLED'
        | 'READY_FOR_DELIVERY'
        | 'OUT_FOR_DELIVERY'
        | 'DELIVERED'
        | 'PROCESSING';
    storeStatuses?: StoreOrderStatus[];
    paymentStatus: PaymentStatus;
    paymentMethod: 'STRIPE';
    stripeSessionId?: string;
    transactionId?: string;
    subtotal: number;
    discountAmount: number;
    deliveryCharge: number;
    totalAmount: number;
    createdAt: Date;
    paidAt?: Date;
    processingAt?: Date;
    refundId?: string;
}

interface DeductedStock {
    productId: string;
    quantity: number;
}

export const createOrderRouter = (
    ordersCollection: Collection<Order>,
    productsCollection: Collection<Product>,
    transactionsCollection: Collection<Document>,
    auth: ReturnType<typeof createAuth>,
    stripe: Stripe
) => {
    const router = Router();

    // Authenticate Customer
    const getCustomer = async (req: Request, res: Response) => {
        const headers = new Headers(
            Object.entries(req.headers).flatMap(([key, value]) =>
                value === undefined
                    ? []
                    : [[key, Array.isArray(value) ? value.join(', ') : value]]
            )
        );

        const session = await auth.api.getSession({ headers });

        console.log(
            `[auth:getCustomer] session=${session ? 'found' : 'missing'}${
                session
                    ? ` userId=${session.user.id} role=${session.user.accountRole}`
                    : ''
            }`
        );

        if (!session) {
            res.status(401).json({ message: 'Unauthorized' });
            return null;
        }

        if (session.user.accountRole !== 'USER') {
            res.status(403).json({ message: 'Access denied' });
            return null;
        }

        return session.user;
    };

    // Save or update one transaction for an order
    const saveTransaction = async (
        order: Order,
        paymentStatus: PaymentStatus,
        currency: string = process.env.STRIPE_CURRENCY || 'bdt',
        transactionId = '',
        paidAt?: Date,
        refundId?: string
    ) => {
        await transactionsCollection.updateOne(
            {
                orderId: order._id.toString(),
            },
            {
                $set: {
                    orderId: order._id.toString(),
                    orderNumber: order.orderNumber,
                    customerId: order.customerId,
                    customerEmail: order.customerEmail,
                    amount: order.totalAmount,
                    currency,
                    paymentStatus,
                    paymentMethod: 'STRIPE',
                    transactionId,
                    ...(paidAt
                        ? {
                              paidAt,
                              transactionAt: paidAt,
                          }
                        : {}),
                    ...(refundId ? { refundId } : {}),
                },
                $setOnInsert: {
                    createdAt: order.createdAt,
                },
                $unset: {
                    ...(!paidAt
                        ? {
                              paidAt: '',
                              transactionAt: '',
                          }
                        : {}),
                    ...(!refundId
                        ? {
                              refundId: '',
                          }
                        : {}),
                },
            },
            {
                upsert: true,
            }
        );
    };

    // Restore stock if a multi-product deduction cannot be completed
    const restoreStock = async (deductedItems: DeductedStock[]) => {
        for (const item of [...deductedItems].reverse()) {
            const result = await productsCollection.updateOne(
                {
                    _id: new ObjectId(item.productId),
                },
                {
                    $inc: {
                        stock: item.quantity,
                    },
                }
            );

            if (result.modifiedCount !== 1) {
                throw new Error(
                    `Failed to restore stock for product ${item.productId}`
                );
            }
        }
    };

    // Process a confirmed Stripe payment exactly once
    const processPaidOrder = async (
        order: Order,
        checkoutSession: Stripe.Checkout.Session
    ) => {
        if (checkoutSession.payment_status !== 'paid') {
            return;
        }

        const transactionId =
            typeof checkoutSession.payment_intent === 'string'
                ? checkoutSession.payment_intent
                : checkoutSession.payment_intent?.id || checkoutSession.id;

        // Claim this order before changing stock.
        // Duplicate webhook calls cannot claim the same pending order.
        const claimResult = await ordersCollection.updateOne(
            {
                _id: order._id,
                paymentStatus: 'PENDING',
            },
            {
                $set: {
                    paymentStatus: 'PROCESSING',
                    processingAt: new Date(),
                    transactionId,
                },
            }
        );

        if (claimResult.modifiedCount !== 1) {
            return;
        }

        const deductedItems: DeductedStock[] = [];

        try {
            // Atomically deduct stock only when sufficient stock exists.
            for (const item of order.items) {
                const result = await productsCollection.updateOne(
                    {
                        _id: new ObjectId(item.productId),
                        stock: { $gte: item.quantity },
                        isActive: true,
                    },
                    {
                        $inc: {
                            stock: -item.quantity,
                        },
                    }
                );

                if (result.modifiedCount !== 1) {
                    throw new Error(
                        `INSUFFICIENT_STOCK:${item.productId}`
                    );
                }

                deductedItems.push({
                    productId: item.productId,
                    quantity: item.quantity,
                });
            }
        } catch (stockError) {
            // Restore every product already deducted in this order.
            try {
                await restoreStock(deductedItems);
            } catch (rollbackError) {
                console.error(
                    'Stock rollback failed:',
                    rollbackError
                );

                // Keep PROCESSING so another webhook cannot deduct stock again.
                throw rollbackError;
            }

            const isInsufficientStock =
                stockError instanceof Error &&
                stockError.message.startsWith('INSUFFICIENT_STOCK:');

            if (!isInsufficientStock) {
                await ordersCollection.updateOne(
                    {
                        _id: order._id,
                        paymentStatus: 'PROCESSING',
                    },
                    {
                        $set: {
                            paymentStatus: 'PENDING',
                        },
                        $unset: {
                            processingAt: '',
                        },
                    }
                );

                throw stockError;
            }

            // The customer has already paid, so refund the Stripe payment.
            const paymentIntentId =
                typeof checkoutSession.payment_intent === 'string'
                    ? checkoutSession.payment_intent
                    : checkoutSession.payment_intent?.id;

            if (!paymentIntentId) {
                await ordersCollection.updateOne(
                    {
                        _id: order._id,
                        paymentStatus: 'PROCESSING',
                    },
                    {
                        $set: {
                            paymentStatus: 'PENDING',
                        },
                        $unset: {
                            processingAt: '',
                        },
                    }
                );

                throw new Error(
                    'Cannot refund payment: Stripe PaymentIntent is missing.'
                );
            }

            let refund: Stripe.Refund;

            try {
                refund = await stripe.refunds.create(
                    {
                        payment_intent: paymentIntentId,
                    },
                    {
                        idempotencyKey: `greenbasket-stock-refund-${order._id.toString()}`,
                    }
                );
            } catch (refundError) {
                // Keep the payment eligible for a later webhook retry.
                await ordersCollection.updateOne(
                    {
                        _id: order._id,
                        paymentStatus: 'PROCESSING',
                    },
                    {
                        $set: {
                            paymentStatus: 'PENDING',
                        },
                        $unset: {
                            processingAt: '',
                        },
                    }
                );

                console.error('Stripe refund failed:', refundError);
                throw refundError;
            }

            const paidAt = new Date();

            const failedOrderResult = await ordersCollection.updateOne(
                {
                    _id: order._id,
                    paymentStatus: 'PROCESSING',
                },
                {
                    $set: {
                        paymentStatus: 'FAILED',
                        status: 'CANCELLED',
                        transactionId,
                        paidAt,
                        refundId: refund.id,
                    },
                    $unset: {
                        processingAt: '',
                    },
                }
            );

            if (failedOrderResult.modifiedCount !== 1) {
                throw new Error(
                    `Could not update refunded order ${order._id.toString()}`
                );
            }

            await saveTransaction(
                order,
                'FAILED',
                checkoutSession.currency || 'bdt',
                transactionId,
                paidAt,
                refund.id
            );

            console.warn(
                `Order ${order.orderNumber} was refunded because stock was insufficient. Refund: ${refund.id}`
            );

            return;
        }

        // All products have sufficient stock and have been deducted.
        const paidAt = new Date();

        try {
            // Store payment time and transaction details.
            await saveTransaction(
                order,
                'PAID',
                checkoutSession.currency || 'bdt',
                transactionId,
                paidAt
            );

            const paidOrderResult = await ordersCollection.updateOne(
                {
                    _id: order._id,
                    paymentStatus: 'PROCESSING',
                },
                {
                    $set: {
                        paymentStatus: 'PAID',
                        status: 'PENDING',
                        storeStatuses:
                            order.storeStatuses ??
                            [
                                ...new Set(
                                    order.items.map((item) => item.storeName)
                                ),
                            ].map((storeName) => ({
                                storeName,
                                status: 'PENDING' as const,
                            })),
                        transactionId,
                        paidAt,
                    },
                    $unset: {
                        processingAt: '',
                    },
                }
            );

            if (paidOrderResult.modifiedCount !== 1) {
                throw new Error(
                    `Could not mark order ${order._id.toString()} as paid`
                );
            }
        } catch (error) {
            // Undo stock deductions if the payment/order update could not finish.
            try {
                await restoreStock(deductedItems);

                await ordersCollection.updateOne(
                    {
                        _id: order._id,
                        paymentStatus: 'PROCESSING',
                    },
                    {
                        $set: {
                            paymentStatus: 'PENDING',
                        },
                        $unset: {
                            processingAt: '',
                        },
                    }
                );

                await saveTransaction(
                    order,
                    'PENDING',
                    checkoutSession.currency || 'bdt',
                    ''
                );
            } catch (rollbackError) {
                console.error(
                    'Payment processing rollback failed:',
                    rollbackError
                );
            }

            throw error;
        }
    };

    // Customer Dashboard
    router.get('/customer/dashboard', async (req: Request, res: Response) => {
        try {
            const customer = await getCustomer(req, res);
            if (!customer) return;

            const customerId = customer.id;

            const [
                totalOrders,
                pendingOrders,
                deliveredOrders,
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

            return res.json({
                totalOrders,
                pendingOrders,
                deliveredOrders,
                cancelledOrders,
                recentOrders,
            });
        } catch (error) {
            console.error('Customer dashboard error:', error);

            return res.status(500).json({
                message: 'Failed to load dashboard',
            });
        }
    });

    // Get All Customer Orders
    router.get('/customer/orders', async (req: Request, res: Response) => {
        try {
            const customer = await getCustomer(req, res);
            if (!customer) return;

            const orders = await ordersCollection
                .find({ customerId: customer.id })
                .sort({ createdAt: -1 })
                .toArray();

            return res.status(200).json({ orders });
        } catch (error) {
            console.error('Get customer orders error:', error);

            return res.status(500).json({
                message: 'Failed to load orders',
            });
        }
    });

    // Cancel Customer Order
    router.post(
        '/customer/orders/:orderId/cancel',
        async (req: Request, res: Response) => {
            try {
                const customer = await getCustomer(req, res);
                if (!customer) return;

                const orderId = String(req.params.orderId);

                if (!ObjectId.isValid(orderId)) {
                    return res.status(400).json({
                        message: 'Invalid order ID',
                    });
                }

                const order = await ordersCollection.findOne({
                    _id: new ObjectId(orderId),
                    customerId: customer.id,
                });

                if (!order) {
                    return res.status(404).json({
                        message: 'Order not found',
                    });
                }

                if (
                    order.status !== 'PENDING' ||
                    order.paymentStatus !== 'PENDING'
                ) {
                    return res.status(409).json({
                        message:
                            'Only unpaid pending orders can be cancelled.',
                    });
                }

                let checkoutSession: Stripe.Checkout.Session | null = null;

                if (order.stripeSessionId) {
                    checkoutSession =
                        await stripe.checkout.sessions.retrieve(
                            order.stripeSessionId
                        );

                    if (
                        checkoutSession.payment_status === 'paid' ||
                        checkoutSession.status === 'complete'
                    ) {
                        return res.status(409).json({
                            message:
                                'This order has already been paid or completed.',
                        });
                    }

                    if (checkoutSession.status === 'open') {
                        await stripe.checkout.sessions.expire(
                            order.stripeSessionId
                        );
                    }
                }

                const result = await ordersCollection.updateOne(
                    {
                        _id: new ObjectId(orderId),
                        customerId: customer.id,
                        status: 'PENDING',
                        paymentStatus: 'PENDING',
                    },
                    {
                        $set: {
                            status: 'CANCELLED',
                            paymentStatus: 'EXPIRED',
                        },
                    }
                );

                if (result.modifiedCount !== 1) {
                    return res.status(409).json({
                        message:
                            'Order status changed. Please refresh and try again.',
                    });
                }

                await saveTransaction(
                    order,
                    'EXPIRED',
                    checkoutSession?.currency || 'bdt',
                    ''
                );

                return res.status(200).json({
                    message: 'Order cancelled successfully',
                });
            } catch (error) {
                console.error('Cancel customer order error:', error);

                return res.status(500).json({
                    message: 'Failed to cancel order',
                });
            }
        }
    );

    // Create Stripe Checkout Session
    router.post('/checkout/session', async (req: Request, res: Response) => {
        let createdOrderId: ObjectId | null = null;
        let createdSessionId: string | null = null;

        try {
            const customer = await getCustomer(req, res);
            if (!customer) return;

            const { items, deliveryInfo } = req.body;

            if (!Array.isArray(items) || items.length === 0) {
                return res.status(400).json({
                    message: 'Cart is empty',
                });
            }

            if (
                !deliveryInfo ||
                typeof deliveryInfo.name !== 'string' ||
                typeof deliveryInfo.phone !== 'string' ||
                typeof deliveryInfo.address !== 'string' ||
                !deliveryInfo.name.trim() ||
                !deliveryInfo.phone.trim() ||
                !deliveryInfo.address.trim()
            ) {
                return res.status(400).json({
                    message: 'Valid delivery information is required',
                });
            }

            const quantities = new Map<string, number>();

            for (const item of items) {
                if (
                    typeof item.productId !== 'string' ||
                    !ObjectId.isValid(item.productId) ||
                    !Number.isInteger(item.quantity) ||
                    item.quantity < 1
                ) {
                    return res.status(400).json({
                        message: 'Invalid cart item',
                    });
                }

                quantities.set(
                    item.productId,
                    (quantities.get(item.productId) || 0) + item.quantity
                );
            }

            const productIds = [...quantities.keys()].map(
                (id) => new ObjectId(id)
            );

            const products = await productsCollection
                .find({
                    _id: { $in: productIds },
                    isActive: true,
                })
                .toArray();

            if (products.length !== productIds.length) {
                return res.status(400).json({
                    message: 'Some products are unavailable',
                });
            }

            const orderItems: OrderItem[] = [];

            for (const product of products) {
                const quantity =
                    quantities.get(product._id.toString()) || 0;

                if (product.stock < quantity) {
                    return res.status(400).json({
                        message: `${product.name} has insufficient stock`,
                    });
                }

                const unitPrice =
                    product.price -
                    (product.price * product.discount) / 100;

                orderItems.push({
                    productId: product._id.toString(),
                    name: product.name,
                    image: product.image,
                    storeName: product.storeName,
                    category: product.category,
                    unit: product.unit,
                    price: product.price,
                    discount: product.discount,
                    unitPrice,
                    quantity,
                    subtotal: unitPrice * quantity,
                });
            }

            // Calculate original subtotal, discount and final payable
            const subtotal = orderItems.reduce(
                (total, item) => total + item.price * item.quantity,
                0
            );

            const discountedSubtotal = orderItems.reduce(
                (total, item) => total + item.subtotal,
                0
            );

            const discountAmount = subtotal - discountedSubtotal;
            const deliveryCharge = DELIVERY_CHARGE;
            const totalAmount = discountedSubtotal + deliveryCharge;

            const orderNumber = `GB-${Date.now()}`;
            const clientUrl =
                process.env.CLIENT_URL || 'http://localhost:3000';

            const order: Order = {
                customerId: customer.id,
                customerEmail: customer.email,
                orderNumber,
                items: orderItems,
                deliveryInfo: {
                    name: deliveryInfo.name.trim(),
                    phone: deliveryInfo.phone.trim(),
                    address: deliveryInfo.address.trim(),
                },
                status: 'PENDING',
                storeStatuses: [
                    ...new Set(orderItems.map((item) => item.storeName)),
                ].map((storeName) => ({
                    storeName,
                    status: 'PENDING' as const,
                })),
                paymentStatus: 'PENDING',
                paymentMethod: 'STRIPE',
                subtotal,
                discountAmount,
                deliveryCharge,
                totalAmount,
                createdAt: new Date(),
            };

            const insertResult = await ordersCollection.insertOne(order);
            createdOrderId = insertResult.insertedId;

            const checkoutSession =
                await stripe.checkout.sessions.create({
                    mode: 'payment',
                    customer_email: customer.email,
                    line_items: [
                        ...orderItems.map((item) => ({
                            price_data: {
                                currency:
                                    process.env.STRIPE_CURRENCY || 'bdt',
                                product_data: {
                                    name: item.name,
                                    description: `${item.quantity} ${item.unit}`,
                                },
                                unit_amount: Math.round(
                                    item.unitPrice * 100
                                ),
                            },
                            quantity: item.quantity,
                        })),
                        {
                            price_data: {
                                currency:
                                    process.env.STRIPE_CURRENCY || 'bdt',
                                product_data: {
                                    name: 'Delivery Charge',
                                },
                                unit_amount: DELIVERY_CHARGE * 100,
                            },
                            quantity: 1,
                        },
                    ],
                    metadata: {
                        orderId: createdOrderId.toString(),
                        customerId: customer.id,
                        orderNumber,
                    },
                    success_url: `${clientUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
                    cancel_url: `${clientUrl}/checkout/cancel?order_id=${createdOrderId.toString()}`,
                });

            createdSessionId = checkoutSession.id;

            await ordersCollection.updateOne(
                { _id: createdOrderId },
                {
                    $set: {
                        stripeSessionId: checkoutSession.id,
                    },
                }
            );

            await saveTransaction(
                order,
                'PENDING',
                checkoutSession.currency ||
                    process.env.STRIPE_CURRENCY ||
                    'bdt',
                ''
            );

            return res.status(200).json({
                checkoutUrl: checkoutSession.url,
                orderId: createdOrderId.toString(),
                orderNumber,
            });
        } catch (error) {
            console.error('Checkout session error:', error);

            // Clean up an incomplete checkout
            if (createdSessionId) {
                try {
                    const session =
                        await stripe.checkout.sessions.retrieve(
                            createdSessionId
                        );

                    if (session.status === 'open') {
                        await stripe.checkout.sessions.expire(
                            createdSessionId
                        );
                    }
                } catch (cleanupError) {
                    console.error(
                        'Checkout cleanup error:',
                        cleanupError
                    );
                }
            }

            if (createdOrderId) {
                await transactionsCollection.deleteOne({
                    orderId: createdOrderId.toString(),
                });

                await ordersCollection.deleteOne({
                    _id: createdOrderId,
                });
            }

            return res.status(500).json({
                message: 'Failed to create checkout session',
            });
        }
    });

    // Verify Stripe Checkout Session
    // Also reconciles a paid session if its webhook was missed
    router.get(
        '/checkout/session/:sessionId',
        async (req: Request, res: Response) => {
            try {
                const customer = await getCustomer(req, res);
                if (!customer) return;

                const sessionId = req.params.sessionId;

                if (!sessionId || typeof sessionId !== 'string') {
                    return res.status(400).json({
                        message: 'Invalid checkout session ID',
                    });
                }

                const checkoutSession =
                    await stripe.checkout.sessions.retrieve(sessionId);

                const metadata = checkoutSession.metadata;

                if (
                    metadata?.customerId !== customer.id ||
                    !metadata.orderId ||
                    !ObjectId.isValid(metadata.orderId)
                ) {
                    return res.status(403).json({
                        message: 'Invalid checkout session',
                    });
                }

                const order = await ordersCollection.findOne({
                    _id: new ObjectId(metadata.orderId),
                    customerId: customer.id,
                    stripeSessionId: sessionId,
                });

                if (!order) {
                    return res.status(404).json({
                        message: 'Order not found',
                    });
                }

                if (
                    checkoutSession.payment_status === 'paid' &&
                    order.paymentStatus === 'PENDING'
                ) {
                    await processPaidOrder(order, checkoutSession);
                }

                const updatedOrder = await ordersCollection.findOne({
                    _id: order._id,
                    customerId: customer.id,
                });

                return res.status(200).json({
                    paymentStatus: updatedOrder?.paymentStatus,
                    orderStatus: updatedOrder?.status,
                    orderNumber: updatedOrder?.orderNumber,
                    subtotal: updatedOrder?.subtotal,
                    discountAmount: updatedOrder?.discountAmount,
                    deliveryCharge: updatedOrder?.deliveryCharge,
                    totalAmount: updatedOrder?.totalAmount,
                    createdAt: updatedOrder?.createdAt,
                    paidAt: updatedOrder?.paidAt,
                });
            } catch (error) {
                console.error('Checkout verification error:', error);

                return res.status(500).json({
                    message: 'Failed to verify payment',
                });
            }
        }
    );

    // Stripe Webhook
    router.post('/webhook', async (req: Request, res: Response) => {
        const signature = req.headers['stripe-signature'];
        const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

        if (!signature || !webhookSecret) {
            return res.status(400).send(
                'Missing Stripe webhook signature or secret'
            );
        }

        let event: Stripe.Event;

        try {
            event = stripe.webhooks.constructEvent(
                req.body,
                signature,
                webhookSecret
            );
        } catch (error) {
            console.error('Webhook signature verification failed:', error);

            return res.status(400).send('Invalid webhook signature');
        }

        try {
            // Successful payment
            if (event.type === 'checkout.session.completed') {
                const checkoutSession =
                    event.data.object as Stripe.Checkout.Session;

                if (
                    checkoutSession.payment_status === 'paid' &&
                    checkoutSession.metadata?.orderId &&
                    ObjectId.isValid(checkoutSession.metadata.orderId)
                ) {
                    const order = await ordersCollection.findOne({
                        _id: new ObjectId(
                            checkoutSession.metadata.orderId
                        ),
                        customerId: checkoutSession.metadata.customerId,
                        stripeSessionId: checkoutSession.id,
                    });

                    if (order) {
                        await processPaidOrder(order, checkoutSession);
                    }
                }
            }

            // Delayed payment succeeded
            if (event.type === 'checkout.session.async_payment_succeeded') {
                const checkoutSession =
                    event.data.object as Stripe.Checkout.Session;

                if (
                    checkoutSession.metadata?.orderId &&
                    ObjectId.isValid(checkoutSession.metadata.orderId)
                ) {
                    const order = await ordersCollection.findOne({
                        _id: new ObjectId(
                            checkoutSession.metadata.orderId
                        ),
                        stripeSessionId: checkoutSession.id,
                    });

                    if (order) {
                        await processPaidOrder(order, checkoutSession);
                    }
                }
            }

            // Checkout session expired
            if (event.type === 'checkout.session.expired') {
                const checkoutSession =
                    event.data.object as Stripe.Checkout.Session;

                const orderId = checkoutSession.metadata?.orderId;

                if (orderId && ObjectId.isValid(orderId)) {
                    const order = await ordersCollection.findOne({
                        _id: new ObjectId(orderId),
                        stripeSessionId: checkoutSession.id,
                    });

                    if (order && order.paymentStatus === 'PENDING') {
                        const result = await ordersCollection.updateOne(
                            {
                                _id: order._id,
                                paymentStatus: 'PENDING',
                            },
                            {
                                $set: {
                                    paymentStatus: 'EXPIRED',
                                    status: 'CANCELLED',
                                },
                            }
                        );

                        if (result.modifiedCount === 1) {
                            await saveTransaction(
                                order,
                                'EXPIRED',
                                checkoutSession.currency || 'bdt',
                                ''
                            );
                        }
                    }
                }
            }

            // Confirmed delayed payment failure
            if (event.type === 'checkout.session.async_payment_failed') {
                const checkoutSession =
                    event.data.object as Stripe.Checkout.Session;

                const orderId = checkoutSession.metadata?.orderId;

                if (orderId && ObjectId.isValid(orderId)) {
                    const order = await ordersCollection.findOne({
                        _id: new ObjectId(orderId),
                        stripeSessionId: checkoutSession.id,
                    });

                    if (order && order.paymentStatus === 'PENDING') {
                        const result = await ordersCollection.updateOne(
                            {
                                _id: order._id,
                                paymentStatus: 'PENDING',
                            },
                            {
                                $set: {
                                    paymentStatus: 'FAILED',
                                    status: 'CANCELLED',
                                },
                            }
                        );

                        if (result.modifiedCount === 1) {
                            const transactionId =
                                typeof checkoutSession.payment_intent ===
                                'string'
                                    ? checkoutSession.payment_intent
                                    : checkoutSession.payment_intent?.id || '';

                            await saveTransaction(
                                order,
                                'FAILED',
                                checkoutSession.currency || 'bdt',
                                transactionId
                            );
                        }
                    }
                }
            }

            return res.status(200).json({
                received: true,
            });
        } catch (error) {
            console.error('Webhook processing error:', error);

            return res.status(500).json({
                message: 'Webhook processing failed',
            });
        }
    });

    return router;
};
