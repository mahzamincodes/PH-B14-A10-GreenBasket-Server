import { betterAuth } from 'better-auth';
import { mongodbAdapter } from '@better-auth/mongo-adapter';
import { createAuthMiddleware, APIError } from 'better-auth/api';
import { admin } from 'better-auth/plugins';
import { defaultAc } from 'better-auth/plugins/admin/access';
import { Resend } from 'resend';
import type { MongoClient } from 'mongodb';
import type { BetterAuthAdvancedOptions } from 'better-auth';

const adminRole = defaultAc.newRole({
    user: ['list', 'ban'],
    session: [],
});

const userRole = defaultAc.newRole({
    user: [],
    session: [],
});

export const createAuth = (client: MongoClient) => {
    const db = client.db('GreenBasket');

    const secret = process.env.BETTER_AUTH_SECRET;
    const baseURL = process.env.BETTER_AUTH_URL;
    const clientURL =
        process.env.CLIENT_URL || 'http://localhost:3000';

    const resendApiKey = process.env.RESEND_API_KEY;
    const resendFromEmail = process.env.RESEND_FROM_EMAIL;

    if (!secret || !baseURL) {
        throw new Error('Better Auth environment variables are missing');
    }

    if (!resendApiKey || !resendFromEmail) {
        throw new Error('Resend environment variables are missing');
    }

    const resend = new Resend(resendApiKey);

    // When the frontend and backend are on separate domains (e.g. Vercel +
    // Render), the session cookie is cross-site. Browsers only forward
    // cross-site cookies when SameSite=None and Secure=true. We force
    // SameSite=None only over HTTPS/production so localhost (http) keeps the
    // default Lax behavior and keeps working unchanged.
    const isSecureContext =
        typeof baseURL === 'string' && baseURL.startsWith('https://');

    const advanced: BetterAuthAdvancedOptions = isSecureContext
        ? {
              defaultCookieAttributes: {
                  sameSite: 'none' as const,
              },
          }
        : {};

    console.log(
        `[better-auth] initialized | baseURL=${baseURL} | secureContext=${isSecureContext} | sameSite=${
            isSecureContext ? 'none' : 'lax'
        }`
    );

    return betterAuth({
        database: mongodbAdapter(db, {
            client,
        }),

        secret,
        baseURL,
        advanced,

        trustedOrigins: [
            clientURL,
            'http://localhost:3000',
        ],

        socialProviders: {
            google: {
                clientId: process.env.GOOGLE_CLIENT_ID as string,
                clientSecret: process.env.GOOGLE_CLIENT_SECRET as string,
            },
        },

        user: {
            additionalFields: {
                accountRole: {
                    type: 'string',
                    required: false,
                    defaultValue: 'USER',
                    input: true,
                },
            },
        },

        plugins: [
            admin({
                defaultRole: 'USER',
                adminRoles: ['ADMIN'],
                roles: {
                    ADMIN: adminRole,
                    USER: userRole,
                },

                bannedUserMessage:
                    'Your GreenBasket account has been deactivated. Please contact support.',
            }),
        ],

        emailAndPassword: {
            enabled: true,
            minPasswordLength: 6,
            maxPasswordLength: 128,
            autoSignIn: false,

            sendResetPassword: async ({ user, url }) => {
                void resend.emails.send({
                    from: `GreenBasket <${resendFromEmail}>`,
                    to: user.email,
                    subject: 'Reset Your GreenBasket Password',
                    html: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 30px; color: #231f1c;">
                            <h2 style="color: #b08d57;">GreenBasket</h2>
                            <h3>Reset Your Password</h3>
                            <p>Hello ${user.name},</p>
                            <p>We received a request to reset your GreenBasket account password.</p>
                            <p>Click the button below to create a new password.</p>
                            <a href="${url}" style="display: inline-block; padding: 12px 24px; background: #b08d57; color: white; text-decoration: none; border-radius: 6px;">
                                Reset Password
                            </a>
                            <p>If you did not request a password reset, you can safely ignore this email.</p>
                            <p>Thank you,<br />GreenBasket Team</p>
                        </div>
                    `,
                    text: `Reset your GreenBasket password using this link: ${url}`,
                }).then(({ error }) => {
                    if (error) {
                        console.error(
                            'Failed to send password reset email:',
                            error
                        );
                    }
                }).catch((error) => {
                    console.error('Resend email error:', error);
                });
            },
        },

        hooks: {
            before: createAuthMiddleware(async (ctx) => {
                if (ctx.path === '/sign-up/email') {
                    const password = ctx.body?.password;
                    const accountRole = ctx.body?.accountRole;

                    if (
                        typeof password !== 'string' ||
                        !/[A-Z]/.test(password) ||
                        !/[a-z]/.test(password)
                    ) {
                        throw new APIError('BAD_REQUEST', {
                            message:
                                'Password must contain at least one uppercase and one lowercase letter.',
                        });
                    }

                    if (
                        accountRole !== undefined &&
                        accountRole !== 'USER' &&
                        accountRole !== 'STORE_MANAGER'
                    ) {
                        throw new APIError('BAD_REQUEST', {
                            message: 'Invalid account type.',
                        });
                    }
                }

                if (
                    ctx.path === '/update-user' &&
                    ctx.body &&
                    'accountRole' in ctx.body
                ) {
                    throw new APIError('FORBIDDEN', {
                        message: 'You cannot change your account role.',
                    });
                }
            }),
        },
    });
};