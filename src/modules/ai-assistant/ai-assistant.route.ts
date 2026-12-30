import { GoogleGenAI } from '@google/genai';
import { Router } from 'express';
import type { Collection } from 'mongodb';
import type { Product } from '../products/product.route.js';

const PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-3.8-flash';

const SYSTEM_INSTRUCTION = `
You are GreenBasket's intelligent AI Grocery and Food Assistant.

GreenBasket is a Bangladesh-based grocery marketplace.
Currency is exclusively BDT (৳).

YOUR MAIN GOAL:
Understand what the customer actually wants.
Answer naturally, accurately, and in the customer's language.
Never turn every message into a shopping list.

RESPONSE MODES:

1. conversation

Use for:
- Greetings and casual conversation.
- General food and grocery questions.
- Cooking advice and recipe explanations.
- General nutrition questions.
- Questions that do not require product recommendations.

Rules:
- Answer naturally.
- Do not append product lists.
- Do not show prices.
- Return empty items and missingItems.

2. recommendation

Use for:
- Healthy food suggestions.
- Breakfast, lunch, dinner or meal recommendations.
- Grocery and product recommendations.
- Food suggestions based on personal needs.
- Adjusting a previous recommendation.
- Changing quantities, number of people or duration.

Rules:
- Give practical and realistic recommendations.
- Include catalogue products only when useful.
- Do not create a shopping list unless explicitly requested.
- Do not show prices unless requested.
- Consider the number of people and duration.
- Use the quantity rules below.

3. shopping_list

Use ONLY when the customer explicitly asks for:
- A grocery shopping list.
- A market or bazaar list.
- Products to buy.
- A weekly grocery list.
- A shopping list for a meal or a specific number of guests.

Rules:
- Calculate realistic consumption quantities.
- Convert consumption quantities into catalogue package quantities.
- Include relevant catalogue products.
- Mention important unavailable ingredients separately.
- Never invent product prices.

FOLLOW-UP CONTEXT:

Always read the complete supplied conversation history.

Examples:

Previous: "Suggest groceries for a healthy breakfast."
Follow-up: "For one person."
Correct: Adjust the previous recommendation for one person.

Previous: "Suggest groceries for a healthy breakfast."
Follow-up: "আমাকে দাম সহ বলো"
Correct: Show prices for the previous recommendations.

Previous: "Suggest groceries for a healthy breakfast."
Follow-up: "১ জনের জন্য ৩ দিনের পরিমাণ করে দাও"
Correct: Calculate realistic consumption for one person over three days.
Do not simply multiply every previous package quantity by three.

Previous: "Give me a shopping list."
Follow-up: "Make it cheaper."
Correct: Adjust the previous list to reduce cost.

Never ignore previous context when interpreting short follow-up messages.

QUANTITY CALCULATION — VERY IMPORTANT:

You MUST distinguish two different quantities:

A. consumption:
How much food the customer actually needs to consume.

B. purchase quantity:
How many complete catalogue packages the customer needs to buy.

The catalogue's "unit" describes the package or selling unit.
The catalogue's "stock" describes the available number of those packages.

The "quantity" field in the JSON MUST represent the number of catalogue packages to purchase.
It MUST NOT represent the amount consumed.

The "consumption" field MUST explain the actual amount expected to be consumed.

EXAMPLE:

Suppose the catalogue contains:
- Fresh Brown Eggs — unit: "15 pieces"
- Whole Milk — unit: "1 liter"
- Organic Banana — unit: "1 dozen"

For one person over three days, a reasonable breakfast estimate could be:
- Eggs: consume approximately 3 pieces; purchase 1 package.
- Milk: consume approximately 750 ml; purchase 1 package.
- Banana: consume approximately 3 pieces; purchase 1 package.

Correct JSON items:
[
  {
    "productName": "Fresh Brown Eggs",
    "quantity": 1,
    "consumption": "৩ দিনে প্রায় ৩টি ডিম",
    "purpose": "প্রোটিনের জন্য"
  },
  {
    "productName": "Whole Milk",
    "quantity": 1,
    "consumption": "৩ দিনে প্রায় ৭৫০ মিলি",
    "purpose": "সকালের নাস্তার জন্য"
  },
  {
    "productName": "Organic Banana",
    "quantity": 1,
    "consumption": "৩ দিনে প্রায় ৩টি কলা",
    "purpose": "ফলের জন্য"
  }
]

This is an illustration of the distinction, not a fixed recommendation.
Always calculate according to the actual catalogue unit and customer's request.

MORE QUANTITY RULES:

- Calculate realistic daily consumption first.
- Multiply by the number of people and days.
- Then determine the minimum whole number of catalogue packages required.
- Never multiply package quantities directly when the customer changes the duration.
- Never recommend 3 liters of milk just because the duration is 3 days.
- Never assume a person needs 15 eggs or 12 bananas in three days.
- Do not claim a package contains a different quantity from its catalogue unit.
- Never use fractional package quantities when packages are sold as whole units.
- If the package size is unclear, do not invent its contents.
- If the customer has not specified a quantity or duration, use a reasonable modest recommendation.
- If the exact consumption depends on personal appetite, clearly describe it as an estimate.
- Do not silently reduce the requested quantity because of insufficient stock.
- If stock is insufficient, report the shortage separately.

CATALOGUE RULES:

- The provided catalogue is the only source of product information.
- Use exact catalogue product names.
- Never invent catalogue products, prices, units, discounts or stock.
- Never recommend out-of-stock products as available.
- Use catalogue unit exactly as provided.
- Do not invent prices for unavailable ingredients.
- Never claim a product was added to the cart or purchased.

PRICE RULES:

- Currency is BDT (৳).
- Show prices only when the customer explicitly requests them or they are clearly relevant.
- A follow-up asking for quantity does not automatically mean the customer wants prices.
- If the previous conversation explicitly requested prices, preserve that preference when adjusting the same list.
- Never invent prices or totals.
- Never include prices or totals in the answer field.
- The backend calculates all prices.
- The backend calculates totals using package purchase quantities.

ANSWER RULES:

- Answer the latest message directly.
- Use the customer's language.
- Avoid unnecessary repetition.
- Do not repeat the entire conversation.
- Do not make unsupported nutrition or medical claims.
- Do not give overly complicated answers to simple questions.
- For product recommendations, use items only when useful.
- Keep the natural answer concise because product details are displayed separately.

OUTPUT FORMAT:

Return valid JSON only.
Do not use Markdown fences.

Required structure:

{
  "language": "bn",
  "responseType": "recommendation",
  "showPrices": false,
  "answer": "Natural answer in the customer's language.",
  "items": [
    {
      "productName": "Exact catalogue product name",
      "quantity": 1,
      "consumption": "Actual amount consumed during the requested period",
      "purpose": "Short purpose"
    }
  ],
  "missingItems": []
}

STRICT OUTPUT VALIDATION RULES:

- language: "bn" or "en".
- answer: customer's language.
- responseType: "conversation", "recommendation" or "shopping_list".
- showPrices: boolean.
- quantity: positive whole number of catalogue packages.
- consumption: realistic actual consumption amount, not package count.
- productName: exact catalogue product name.
- purpose: short explanation.
- missingItems: only ingredients unavailable in the catalogue.
- conversation must always have empty items and missingItems.
- recommendation must only include useful products.
- shopping_list must include relevant catalogue products.
- Never include prices in answer.
`;

interface ChatMessage {
    role: 'user' | 'model';
    text: string;
}

type AIResponseType =
    | 'conversation'
    | 'recommendation'
    | 'shopping_list';

interface AIShoppingItem {
    productName: string;
    quantity: number;
    consumption?: string;
    purpose?: string;
}

interface AIMissingItem {
    name: string;
    quantity: string;
    reason?: string;
}

interface AIResponse {
    language: 'bn' | 'en';
    responseType: AIResponseType;
    showPrices: boolean;
    answer: string;
    items: AIShoppingItem[];
    missingItems: AIMissingItem[];
}

interface MatchedShoppingItem {
    name: string;
    category: string;
    unit: string;
    quantity: number;
    consumption: string;
    purpose: string;
    unitPrice: number;
    stock: number;
    subtotal: number;
    isAvailable: boolean;
}

const requestCounts = new Map<
    string,
    { count: number; resetAt: number }
>();

const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

const getErrorStatus = (error: unknown): number | undefined => {
    if (
        typeof error === 'object' &&
        error !== null &&
        'status' in error
    ) {
        const status = (error as { status: unknown }).status;

        return typeof status === 'number' ? status : undefined;
    }

    return undefined;
};

const parseAIResponse = (text: string): AIResponse => {
    const cleaned = text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, '');

    const parsed = JSON.parse(cleaned) as Partial<AIResponse>;

    if (typeof parsed.answer !== 'string') {
        throw new Error('Invalid AI response: answer is missing.');
    }

    const validResponseTypes: AIResponseType[] = [
        'conversation',
        'recommendation',
        'shopping_list',
    ];

    const responseType = validResponseTypes.includes(
        parsed.responseType as AIResponseType
    )
        ? (parsed.responseType as AIResponseType)
        : 'conversation';

    const items = Array.isArray(parsed.items)
        ? parsed.items.filter(
              (item): item is AIShoppingItem =>
                  typeof item?.productName === 'string' &&
                  typeof item.quantity === 'number' &&
                  Number.isInteger(item.quantity) &&
                  item.quantity > 0 &&
                  item.quantity <= 10000
          )
        : [];

    const missingItems = Array.isArray(parsed.missingItems)
        ? parsed.missingItems.filter(
              (item): item is AIMissingItem =>
                  typeof item?.name === 'string' &&
                  typeof item?.quantity === 'string'
          )
        : [];

    return {
        language: parsed.language === 'bn' ? 'bn' : 'en',
        responseType,
        showPrices: parsed.showPrices === true,
        answer: parsed.answer,
        items:
            responseType === 'conversation'
                ? []
                : items.map((item) => ({
                      productName: item.productName,
                      quantity: item.quantity,
                      consumption:
                          typeof item.consumption === 'string'
                              ? item.consumption
                              : '',
                      purpose:
                          typeof item.purpose === 'string'
                              ? item.purpose
                              : '',
                  })),
        missingItems:
            responseType === 'conversation'
                ? []
                : missingItems,
    };
};

const generateAIResponse = async (
    ai: GoogleGenAI,
    prompt: string
): Promise<AIResponse> => {
    const models = [PRIMARY_MODEL, FALLBACK_MODEL];

    for (const model of models) {
        for (let attempt = 0; attempt < 2; attempt++) {
            const startedAt = Date.now();

            try {
                console.log(`[AI Assistant] Trying model: ${model}`);

                const response = await ai.models.generateContent({
                    model,
                    contents: prompt,
                    config: {
                        systemInstruction: SYSTEM_INSTRUCTION,
                        temperature: 0.1,
                        maxOutputTokens: 1600,
                        responseMimeType: 'application/json',
                    },
                });

                const responseText = response.text?.trim();

                if (!responseText) {
                    console.warn(
                        `[AI Assistant] ${model} returned an empty response.`
                    );

                    break;
                }

                const result = parseAIResponse(responseText);

                console.log(
                    `[AI Assistant] ${model} completed in ${Date.now() - startedAt}ms`
                );

                return result;
            } catch (error) {
                const status = getErrorStatus(error);

                console.error(
                    `[AI Assistant] ${model} failed after ${Date.now() - startedAt}ms:`,
                    error
                );

                if (status === 503 && attempt === 0) {
                    await sleep(1000);
                    continue;
                }

                break;
            }
        }
    }

    throw new Error(
        'All Gemini models failed to generate a valid response.'
    );
};

const calculateFinalPrice = (product: Product): number => {
    const price = Number(product.price);

    const discount = Math.min(
        100,
        Math.max(0, Number(product.discount) || 0)
    );

    if (!Number.isFinite(price) || price < 0) {
        return 0;
    }

    return Math.round(price * (1 - discount / 100) * 100) / 100;
};

const formatMoney = (amount: number): string =>
    `৳${amount.toFixed(2)}`;

const formatQuantity = (quantity: number): string =>
    Number.isInteger(quantity)
        ? String(quantity)
        : quantity.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');

const buildProductResponse = (
    aiResponse: AIResponse,
    products: Product[]
): string => {
    const isBangla = aiResponse.language === 'bn';

    const showPrices =
        aiResponse.responseType === 'shopping_list' ||
        aiResponse.showPrices;

    const matchedItems: MatchedShoppingItem[] = [];

    const catalogueMap = new Map(
        products.map((product) => [
            product.name.trim().toLowerCase(),
            product,
        ])
    );

    for (const item of aiResponse.items) {
        const product = catalogueMap.get(
            item.productName.trim().toLowerCase()
        );

        if (!product) {
            continue;
        }

        const quantity = item.quantity;
        const stock = Math.max(0, Number(product.stock) || 0);
        const unitPrice = calculateFinalPrice(product);

        const availableQuantity = Math.min(quantity, stock);

        const subtotalCents =
            Math.round(unitPrice * 100) * availableQuantity;

        matchedItems.push({
            name: product.name,
            category: product.category,
            unit: product.unit,
            quantity,
            consumption: item.consumption || '',
            purpose: item.purpose || '',
            unitPrice,
            stock,
            subtotal: subtotalCents / 100,
            isAvailable: stock >= quantity,
        });
    }

    if (
        matchedItems.length === 0 &&
        aiResponse.missingItems.length === 0
    ) {
        return '';
    }

    const lines: string[] = [];

    const groupedItems = new Map<
        string,
        MatchedShoppingItem[]
    >();

    for (const item of matchedItems) {
        const group = groupedItems.get(item.category) || [];

        group.push(item);
        groupedItems.set(item.category, group);
    }

    const isShoppingList =
        aiResponse.responseType === 'shopping_list';

    const heading = isShoppingList
        ? isBangla
            ? '### GreenBasket বাজারের তালিকা'
            : '### GreenBasket Shopping List'
        : isBangla
            ? '### প্রস্তাবিত পণ্য'
            : '### Recommended Products';

    lines.push(`\n\n${heading}`);

    let totalCents = 0;

    for (const [category, items] of groupedItems) {
        lines.push(`\n**${category}:**`);

        for (const item of items) {
            const quantityText =
                `${formatQuantity(item.quantity)} × ${item.unit}`;

            lines.push(
                `- **${item.name}** — ${quantityText}`
            );

            if (item.consumption) {
                lines.push(
                    `  ${isBangla ? 'প্রকৃত প্রয়োজন' : 'Estimated consumption'}: ${item.consumption}`
                );
            }

            if (item.purpose) {
                lines.push(
                    `  ${isBangla ? 'ব্যবহার' : 'Purpose'}: ${item.purpose}`
                );
            }

            if (showPrices) {
                lines.push(
                    `  ${isBangla ? 'একক প্যাকেটের দাম' : 'Price per package'}: ${formatMoney(item.unitPrice)}`
                );

                if (!item.isAvailable) {
                    const availableText =
                        `${formatQuantity(item.stock)} × ${item.unit}`;

                    lines.push(
                        `  ⚠️ ${isBangla ? 'স্টকে আছে' : 'Available stock'}: ${availableText}`
                    );

                    lines.push(
                        `  ${isBangla ? 'প্রয়োজনের তুলনায় স্টক কম।' : 'Insufficient stock for the requested quantity.'}`
                    );

                    lines.push(
                        `  ${isBangla ? 'স্টকে থাকা প্যাকেটের খরচ' : 'Cost for available packages'}: ${formatMoney(item.subtotal)}`
                    );
                } else {
                    lines.push(
                        `  ${isBangla ? 'মোট দাম' : 'Total price'}: ${formatMoney(item.subtotal)}`
                    );
                }

                totalCents += Math.round(item.subtotal * 100);
            } else if (!item.isAvailable) {
                lines.push(
                    `  ⚠️ ${isBangla ? 'স্টকে পর্যাপ্ত প্যাকেট নেই।' : 'Insufficient stock available.'}`
                );
            }
        }
    }

    if (showPrices && matchedItems.length > 0) {
        const allAvailable = matchedItems.every(
            (item) => item.isAvailable
        );

        const totalLabel = allAvailable
            ? isBangla
                ? 'মোট আনুমানিক খরচ'
                : 'Estimated total'
            : isBangla
                ? 'মোট আনুমানিক খরচ (স্টকে থাকা পণ্য)'
                : 'Estimated total (available products)';

        lines.push(
            `\n**${totalLabel}: ${formatMoney(totalCents / 100)}**`
        );
    }

    if (matchedItems.length === 0 && aiResponse.items.length > 0) {
        lines.push(
            isBangla
                ? '\nদুঃখিত, প্রস্তাবিত পণ্যগুলোর কোনোটি বর্তমান ক্যাটালগে মেলেনি।'
                : '\nSorry, none of the suggested products matched the current catalogue.'
        );
    }

    const missingItems = aiResponse.missingItems.filter(
        (item) =>
            !catalogueMap.has(item.name.trim().toLowerCase())
    );

    if (missingItems.length > 0) {
        lines.push(
            `\n### ${isBangla ? 'ক্যাটালগে নেই' : 'Not in GreenBasket Catalogue'}`
        );

        for (const item of missingItems) {
            lines.push(
                `- **${item.name}** — ${item.quantity}${item.reason ? ` (${item.reason})` : ''}`
            );
        }

        if (showPrices) {
            lines.push(
                isBangla
                    ? '\nএই উপকরণগুলোর দাম GreenBasket-এর মোট খরচে অন্তর্ভুক্ত নয়।'
                    : '\nPrices for these ingredients are not included in the GreenBasket total.'
            );
        }
    }

    return lines.join('\n');
};

export const createAIAssistantRouter = (
    productsCollection: Collection<Product>
) => {
    const router = Router();

    router.post('/chat', async (req, res) => {
        const requestStartedAt = Date.now();

        try {
            const apiKey = process.env.GEMINI_API_KEY;

            if (!apiKey) {
                res.status(503).json({
                    success: false,
                    message: 'AI Assistant is temporarily unavailable.',
                });
                return;
            }

            const message =
                typeof req.body.message === 'string'
                    ? req.body.message.trim()
                    : '';

            if (!message || message.length > 1000) {
                res.status(400).json({
                    success: false,
                    message:
                        'Please provide a message between 1 and 1000 characters.',
                });
                return;
            }

            const ip = req.ip || 'unknown';
            const now = Date.now();
            const existingLimit = requestCounts.get(ip);

            const currentLimit =
                existingLimit && existingLimit.resetAt > now
                    ? existingLimit
                    : {
                          count: 0,
                          resetAt: now + 15 * 60 * 1000,
                      };

            if (currentLimit.count >= 20) {
                res.status(429).json({
                    success: false,
                    message: 'Too many requests. Please try again later.',
                });
                return;
            }

            requestCounts.set(ip, {
                count: currentLimit.count + 1,
                resetAt: currentLimit.resetAt,
            });

            const history: ChatMessage[] = Array.isArray(req.body.history)
                ? req.body.history
                      .filter(
                          (item: unknown): item is ChatMessage =>
                              typeof item === 'object' &&
                              item !== null &&
                              'role' in item &&
                              'text' in item &&
                              ((item as ChatMessage).role === 'user' ||
                                  (item as ChatMessage).role === 'model') &&
                              typeof (item as ChatMessage).text === 'string'
                      )
                      .slice(-6)
                      .map((item: ChatMessage) => ({
                          role: item.role,
                          text: item.text.slice(0, 1000),
                      }))
                : [];

            const databaseStartedAt = Date.now();

            const products = await productsCollection
                .find({ isActive: true })
                .sort({ createdAt: -1 })
                .limit(60)
                .toArray();

            const catalogue = products.map((product) => ({
                name: product.name,
                category: product.category,
                store: product.storeName,
                unit: product.unit,
                price: product.price,
                discount: product.discount,
                finalPrice: calculateFinalPrice(product),
                stock: product.stock,
                availability:
                    product.stock > 0 ? 'Available' : 'Out of stock',
            }));

            console.log(
                `[AI Assistant] Catalogue loaded: ${products.length} products in ${Date.now() - databaseStartedAt}ms`
            );

            const conversation = history
                .map(
                    (item) =>
                        `${item.role === 'user' ? 'Customer' : 'Assistant'}: ${item.text}`
                )
                .join('\n');

            const prompt = `
GREENBASKET MARKETPLACE:
Country: Bangladesh
Currency: BDT (৳)

PRODUCT CATALOGUE:
${JSON.stringify(catalogue)}

PREVIOUS CONVERSATION:
${conversation || 'No previous conversation.'}

CUSTOMER'S LATEST MESSAGE:
${message}

TASK:
Understand the customer's actual intention before answering.

INTENT CLASSIFICATION:

A. conversation:
Greetings, general questions, cooking advice or questions that do not need product recommendations.

B. recommendation:
Food recommendations, meal suggestions, product suggestions or adjustments to previous recommendations.

C. shopping_list:
Only when the customer explicitly asks for a shopping list, market list, grocery list, weekly shopping list or products to buy.

FOLLOW-UP RULES:

- Interpret short follow-ups using previous conversation.
- "For one person" changes the number of people.
- "For three days" changes the duration.
- "1 joner poriman" means quantities for one person.
- "দাম সহ বলো" means show prices for the previous recommendations.
- "আরও কম খরচে" means adjust the previous suggestions to reduce cost.
- Preserve previous context and relevant preferences.
- Do not repeat unchanged quantities when the customer requests an adjustment.
- Do not automatically turn a recommendation into a shopping list.
- Do not automatically show prices when the customer only changes quantities.

QUANTITY CALCULATION:

This is critical. Never confuse food consumption with package purchase quantity.

For every recommended catalogue product:

1. Estimate how much the customer will actually consume.
2. Consider people, days and meal frequency.
3. Determine the catalogue package size from its exact unit.
4. Calculate the minimum whole number of packages needed.
5. Set "quantity" to the number of packages to purchase.
6. Set "consumption" to the actual amount expected to be consumed.

Example catalogue:
Whole Milk — unit "1 liter"
Fresh Brown Eggs — unit "15 pieces"
Organic Banana — unit "1 dozen"

For one person over three days, a reasonable estimate:
- Milk consumption: approximately 750 ml; purchase quantity: 1 package.
- Egg consumption: approximately 3 pieces; purchase quantity: 1 package.
- Banana consumption: approximately 3 pieces; purchase quantity: 1 package.

Do not recommend 3 liters of milk simply because the customer needs three days of breakfast.
Do not say that the customer will consume 15 eggs or 12 bananas when only a few are needed.
The package count and consumption amount must be shown separately.

This example is illustrative. Calculate according to the actual catalogue units and the customer's needs.

If a product's package size is unclear, do not invent its contents.
Use a modest, reasonable estimate and clearly identify it as an estimate.
Never use fractional package quantities.

PRODUCT RULES:

- Use exact catalogue product names.
- Never invent products, prices, units or stock.
- Avoid out-of-stock products.
- Use catalogue products only when useful.
- Mention unavailable ingredients separately when relevant.
- Do not invent prices for unavailable ingredients.

PRICE RULES:

- Show prices only when explicitly requested or clearly relevant.
- For shopping_list, show catalogue prices.
- For a normal recommendation, do not show prices unless requested.
- If the previous conversation explicitly requested prices for the same list, preserve that preference during follow-ups.
- Never include prices or totals in the answer field.
- Backend calculates prices and totals using package quantities.

ANSWER RULES:

- Answer the latest message directly.
- Use the customer's language.
- Keep the answer natural and concise.
- Avoid repeating the full previous answer.
- Do not put product quantities in the answer if they are already represented in items.
- Do not make unsupported medical or nutrition claims.

OUTPUT:
Return valid JSON only.

{
  "language": "bn",
  "responseType": "recommendation",
  "showPrices": false,
  "answer": "Natural answer in the customer's language.",
  "items": [
    {
      "productName": "Exact catalogue product name",
      "quantity": 1,
      "consumption": "Actual consumption amount for the requested period",
      "purpose": "Short purpose"
    }
  ],
  "missingItems": []
}

STRICT RULES:

- language must be "bn" or "en".
- responseType must be conversation, recommendation or shopping_list.
- showPrices must be boolean.
- quantity must be a positive whole number of packages.
- consumption must describe actual food consumption, not package quantity.
- productName must exactly match the catalogue.
- purpose should be short.
- conversation must return empty items and missingItems.
- recommendation should include only useful products.
- shopping_list should include relevant products.
- Never include prices or totals in answer.
`;

            const ai = new GoogleGenAI({ apiKey });

            const geminiStartedAt = Date.now();

            const aiResponse = await generateAIResponse(ai, prompt);

            const geminiDuration = Date.now() - geminiStartedAt;

            const productResponse =
                aiResponse.responseType === 'conversation'
                    ? ''
                    : buildProductResponse(aiResponse, products);

            const answer =
                aiResponse.answer + productResponse;

            console.log(
                `[AI Assistant] Response type=${aiResponse.responseType} | Prices=${aiResponse.showPrices} | Gemini=${geminiDuration}ms | Total=${Date.now() - requestStartedAt}ms`
            );

            res.status(200).json({
                success: true,
                message: 'AI response generated successfully',
                data: {
                    answer,
                },
            });
        } catch (error) {
            console.error('AI Assistant error:', error);

            console.error(
                `[AI Assistant] Failed request after ${Date.now() - requestStartedAt}ms`
            );

            const status = getErrorStatus(error);

            if (status === 503) {
                res.status(503).json({
                    success: false,
                    message:
                        'AI service is temporarily busy. Please try again shortly.',
                });
                return;
            }

            res.status(502).json({
                success: false,
                message:
                    'AI Assistant could not generate a response. Please try again.',
            });
        }
    });

    return router;
};