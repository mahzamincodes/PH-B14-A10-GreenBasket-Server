# GreenBasket – Backend API

GreenBasket is a full-stack smart grocery marketplace and delivery management platform. This repository contains the backend API built with Node.js, Express.js, TypeScript, and MongoDB.

The backend handles authentication, role-based authorization, product management, inventory, order processing, Stripe payments, transaction records, and AI-powered grocery assistance.

## Live Server

- **Backend API:** https://greenbasket-server-dnky.onrender.com
- **Frontend Application:** https://greenbasket-client-nu.vercel.app
- **Client Repository:** https://github.com/mahzamincodes/PH-B14-A10-GreenBasket-Client

## Features

### Authentication and Authorization

- Authentication powered by Better Auth.
- Email and password authentication.
- Google OAuth authentication.
- MongoDB-based authentication storage.
- Secure session management.
- Role-based access control.
- Protected API routes.
- Separate access permissions for customers, administrators, and store managers.
- Store-specific authorization for store managers.

### Product Management

- Retrieve grocery products.
- Retrieve individual product details.
- Product category support.
- Product search and filtering support.
- Product inventory management.
- Create new products.
- Update existing products.
- Delete or deactivate products.
- Product image uploads using Cloudinary.
- Manage product prices, discounts, and stock availability.

### Order Management

- Create customer orders.
- Retrieve customer order history.
- Retrieve order details.
- Manage multi-store orders.
- Track payment and order statuses.
- Update store-specific order statuses.
- Validate order ownership.
- Restrict store managers to their assigned stores.
- Maintain order and transaction records.
- Handle payment-related order updates.

### Payment Integration

- Stripe Checkout integration.
- Create Stripe Checkout sessions.
- Verify payment session information.
- Handle successful payments.
- Handle failed and expired payment sessions.
- Stripe webhook integration.
- Maintain payment transaction records.
- Update order payment status.
- Process paid orders and inventory updates.

### Administrator Management

- Retrieve marketplace dashboard statistics.
- Monitor customers and store managers.
- Monitor stores and products.
- View order statistics.
- Monitor marketplace transactions.
- Manage store managers.
- Assign managers to stores.
- Activate and deactivate store managers.

### Store Manager Management

- Retrieve assigned-store information.
- View store-specific dashboard statistics.
- Manage assigned-store products.
- Monitor product inventory.
- Retrieve assigned-store orders.
- Update store-specific order statuses.
- Monitor completed orders and sales.

### AI Grocery Assistant

- AI-powered grocery assistance using Google Gemini.
- Generate grocery-related responses.
- Provide product recommendations.
- Suggest alternative grocery products.
- Use available product information to support recommendations.

### Image and Email Services

- Cloudinary integration for product image management.
- Multer for handling file uploads.
- Resend integration for email delivery.

## Technology Stack

| Technology | Purpose |
|---|---|
| Node.js | JavaScript runtime |
| Express.js | REST API framework |
| TypeScript | Type safety |
| MongoDB | NoSQL database |
| Better Auth | Authentication |
| Stripe | Online payment processing |
| Cloudinary | Image hosting |
| Multer | File uploads |
| Google Gemini | AI integration |
| Resend | Email delivery |
| CORS | Cross-origin resource sharing |
| dotenv | Environment configuration |

## NPM Packages

### Dependencies

| Package | Purpose |
|---|---|
| `express` | Backend framework |
| `mongodb` | MongoDB database driver |
| `better-auth` | Authentication |
| `@better-auth/mongo-adapter` | Better Auth MongoDB adapter |
| `@google/genai` | Google Gemini integration |
| `stripe` | Payment processing |
| `cloudinary` | Image management |
| `multer` | File uploads |
| `resend` | Email delivery |
| `cors` | CORS configuration |
| `dotenv` | Environment variable management |
| `@types/node` | Node.js type definitions |

### Development Dependencies

| Package | Purpose |
|---|---|
| `typescript` | TypeScript compiler |
| `tsx` | TypeScript development runner |
| `@types/express` | Express type definitions |
| `@types/cors` | CORS type definitions |
| `@types/multer` | Multer type definitions |

## Project Structure

```text
greenbasket-server/
│
├── src/
│   ├── lib/
│   │   └── auth.ts
│   │
│   ├── modules/
│   │   ├── products/
│   │   │   └── product.route.ts
│   │   │
│   │   ├── orders/
│   │   │   └── order.route.ts
│   │   │
│   │   ├── admin/
│   │   │   └── admin.route.ts
│   │   │
│   │   ├── manager/
│   │   │   └── manager.route.ts
│   │   │
│   │   └── ai-assistant/
│   │       └── ai-assistant.route.ts
│   │
│   ├── scripts/
│   │   └── seed-products.ts
│   │
│   └── index.ts
│
├── package.json
├── package-lock.json
├── tsconfig.json
└── .env
```

## API Route Overview

The backend organizes its API into the following route groups:

| Route | Description |
|---|---|
| `/` | Server health message |
| `/api/auth/*` | Better Auth authentication endpoints |
| `/api/products` | Product management |
| `/api/orders` | Order and payment management |
| `/api/orders/webhook` | Stripe webhook endpoint |
| `/api/admin` | Administrator operations |
| `/api/manager` | Store manager operations |
| `/api/ai-assistant` | AI grocery assistant |

**Note:** These are route prefixes mounted by the Express application. Individual HTTP methods and endpoint paths are defined in their respective route modules.

## Database

GreenBasket uses MongoDB as its database.

The database name is:

`GreenBasket`

The backend initializes the following collections:

| Collection | Purpose |
|---|---|
| `user` | User and authentication-related data |
| `products` | Grocery product information |
| `orders` | Customer orders and order statuses |
| `transactions` | Payment and transaction records |

Better Auth uses the MongoDB adapter for authentication data storage.

## Installation and Setup

### Prerequisites

Make sure the following tools and services are available:

- Node.js
- npm
- MongoDB Atlas account
- Stripe account
- Cloudinary account
- Google Cloud OAuth credentials
- Google Gemini API key
- Resend account

### 1. Clone the Repository

```bash
git clone https://github.com/mahzamincodes/PH-B14-A10-GreenBasket-Server.git

cd PH-B14-A10-GreenBasket-Server
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Create a `.env` file in the root directory.

```env
PORT=5000

DB_USER=your_mongodb_username
DB_PASS=your_mongodb_password

BETTER_AUTH_SECRET=your_better_auth_secret
BETTER_AUTH_URL=http://localhost:5000

CLIENT_URL=http://localhost:3000

GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret

RESEND_API_KEY=your_resend_api_key
RESEND_FROM_EMAIL=your_resend_sender_email

STRIPE_SECRET_KEY=your_stripe_secret_key
STRIPE_WEBHOOK_SECRET=your_stripe_webhook_secret

CLOUDINARY_CLOUD_NAME=your_cloudinary_cloud_name
CLOUDINARY_API_KEY=your_cloudinary_api_key
CLOUDINARY_API_SECRET=your_cloudinary_api_secret

GEMINI_API_KEY=your_gemini_api_key
```

**Important:**

- Replace the example values with your own credentials.
- Never upload `.env` to GitHub.
- Keep API keys, OAuth secrets, and payment credentials private.
- Configure the production environment variables separately in your hosting platform.

### 4. Run the Development Server

```bash
npm run dev
```

The server will start at:

`http://localhost:5000`

You can verify the server by opening:

`http://localhost:5000`

Expected response:

```text
GreenBasket server is running!
```

## Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the development server with TSX watch |
| `npm run build` | Compile TypeScript into JavaScript |
| `npm run start` | Start the compiled production server |
| `npm run seed` | Run the product seed script |

### Production Build

Compile the TypeScript source:

```bash
npm run build
```

Start the production server:

```bash
npm run start
```

## Stripe Webhook Configuration

GreenBasket uses Stripe webhooks to receive payment-related events.

The webhook endpoint is:

```text
/api/orders/webhook
```

The backend handles payment events including:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.expired`
- `checkout.session.async_payment_failed`

Configure the webhook endpoint and its signing secret in your Stripe dashboard and server environment variables.

**Important:** The webhook route uses raw request-body parsing for Stripe signature verification. Do not replace this middleware with ordinary JSON parsing for the webhook endpoint.

## Deployment

The GreenBasket backend is deployed on **Render**.

| Configuration | Value |
|---|---|
| Hosting Platform | Render |
| Service Name | greenbasket-server |
| Runtime | Node.js |
| Build Command | `npm ci && npm run build` |
| Start Command | `npm run start` |
| Database | MongoDB Atlas |

**Production API URL:**

https://greenbasket-server-dnky.onrender.com

The frontend is deployed separately on Vercel and communicates with this backend using the configured API URL.

## Security

- Sensitive credentials are managed through environment variables.
- Authentication is handled by Better Auth.
- Protected routes enforce authorization.
- Role-based permissions separate customer, manager, and administrator operations.
- Store managers can only manage their assigned stores.
- Stripe webhook signatures are verified.
- CORS is configured for the frontend origin.
- Payment processing is handled through Stripe.

## Author

**Mahzamin Khan**

- GitHub: [mahzamincodes](https://github.com/mahzamincodes)
- LinkedIn: [Mahzamin Khan](https://www.linkedin.com/in/mahzamin-khan-23877b275/)

---

**GreenBasket – Making Grocery Shopping Smarter and Easier.**