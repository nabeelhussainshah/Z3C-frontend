import { test, expect } from '@playwright/test';
import { mockBackend, signIn, ok, callsTo } from './support/mock-backend';

const CURRENCIES = [
  { code: 'SAR', name: 'Saudi Riyal', decimalPlaces: 2, isBase: true, isActive: true },
];

const CUSTOMER = {
  id: 'cust-1',
  _id: 'cust-1',
  registrationName: 'Acme Corp',
  customerVAT: '300000000000003',
  countryCode: 'SA',
  cityName: 'Riyadh',
};

const makeInvoice = (overrides = {}) => ({
  _id: 'inv-1',
  invoiceNumber: 'INV-2026-000501',
  referenceNumber: 'REF-501',
  status: 'DRAFT',
  invoiceType: 'B2B',
  currency: 'SAR',
  paymentType: 'BANK_TRANSFER',
  paymentTerms: 'Net 30',
  vat: 15,
  isPaid: false,
  paidAt: null,
  customerId: CUSTOMER,
  totalsInCurrency: { grandTotal: 115 },
  lineItems: [
    { description: 'Consulting', productCode: 'C-1', quantity: 1, price: 10000, discount_amount: 0 },
  ],
  createdAt: '2026-12-02T10:00:00.000Z',
  compliance: null,
  clearance: null,
  ...overrides,
});

const page1 = (rows) => ok({ data: rows, meta: { total: rows.length, page: 1, limit: 20, totalPages: 1 } });

test.describe('Invoice Paid Check & Proforma Actions', () => {
  test('invoice list displays paid status, toggles paid on CLEARED invoice without navigating, and filters by paid', async ({ page }) => {
    let rows = [
      makeInvoice({ _id: 'inv-draft', invoiceNumber: 'INV-2026-000501', status: 'DRAFT', isPaid: false }),
      makeInvoice({ _id: 'inv-comp', invoiceNumber: 'INV-2026-000502', status: 'COMPLIANCE_COMPLETED', isPaid: false }),
      makeInvoice({ _id: 'inv-cleared', invoiceNumber: 'INV-2026-000503', status: 'CLEARED', isPaid: false }),
    ];

    const calls = await mockBackend(page, {
      routes: [
        {
          method: 'GET',
          match: (p) => p.endsWith('/invoices'),
          respond: (call) => {
            const isPaidFilter = call.query.get('isPaid');
            const filtered =
              isPaidFilter === 'true'
                ? rows.filter((r) => r.isPaid)
                : isPaidFilter === 'false'
                  ? rows.filter((r) => !r.isPaid)
                  : rows;
            return page1(filtered);
          },
        },
        {
          method: 'PATCH',
          match: (p) => p.endsWith('/invoices/inv-cleared/paid'),
          respond: (call) => {
            rows = rows.map((r) =>
              r._id === 'inv-cleared'
                ? { ...r, isPaid: call.body.isPaid, paidAt: call.body.isPaid ? '2026-12-02T12:00:00.000Z' : null }
                : r
            );
            return ok(rows.find((r) => r._id === 'inv-cleared'));
          },
        },
      ],
    });

    await signIn(page);
    await page.goto('/invoices');

    const draftRow = page.getByRole('row', { name: /INV-2026-000501/ });
    const compRow = page.getByRole('row', { name: /INV-2026-000502/ });
    const clearedRow = page.getByRole('row', { name: /INV-2026-000503/ });

    // Proforma button is shown for DRAFT and COMPLIANCE_COMPLETED, hidden for CLEARED
    await expect(draftRow.getByRole('button', { name: 'Print proforma invoice' })).toBeVisible();
    await expect(compRow.getByRole('button', { name: 'Print proforma invoice' })).toBeVisible();
    await expect(clearedRow.getByRole('button', { name: 'Print proforma invoice' })).toHaveCount(0);

    // Toggle paid on the CLEARED invoice directly from the list
    const paidSwitch = clearedRow.getByRole('switch', { name: 'Paid status for INV-2026-000503' });
    await expect(paidSwitch).toHaveAttribute('aria-checked', 'false');
    await paidSwitch.click();

    // Should stay on /invoices, call PATCH /invoices/inv-cleared/paid, and update pill to Paid
    await expect(page).toHaveURL(/\/invoices$/);
    expect(callsTo(calls, 'PATCH', '/invoices/inv-cleared/paid')[0].body).toEqual({ isPaid: true });
    await expect(paidSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(clearedRow.getByText('Paid', { exact: true })).toBeVisible();

    // Filter by Payment Status = Paid
    await page.getByRole('button', { name: /Filters/ }).click();
    await page.getByLabel('Payment Status').selectOption('true');
    await page.getByRole('button', { name: 'Apply' }).click();

    await expect(page.getByRole('row', { name: /INV-2026-000503/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /INV-2026-000501/ })).toHaveCount(0);
  });

  test('invoice create form submits isPaid=true when checked', async ({ page }) => {
    const calls = await mockBackend(page, {
      routes: [
        { method: 'GET', match: (p) => p.endsWith('/currencies'), respond: () => ok(CURRENCIES) },
        { method: 'GET', match: (p) => p.endsWith('/customers'), respond: () => ok([CUSTOMER]) },
        {
          method: 'POST',
          match: (p) => p.endsWith('/invoices/excl-customer'),
          respond: (call) => ok({ _id: 'inv-created', invoiceNumber: 'INV-2026-000599', ...call.body }, 201),
        },
        { method: 'GET', match: (p) => p.endsWith('/invoices'), respond: () => page1([]) },
      ],
    });

    await signIn(page);
    await page.goto('/invoices/new');

    await page.getByPlaceholder('REF-00000').fill('REF-PAID-NEW');
    await page.getByPlaceholder('e.g. Net 30').fill('Immediate');
    await page.getByText('Select or search customer...').click({ force: true });
    await page.keyboard.type('Acme');
    await page.getByText('Acme Corp', { exact: true }).click();

    const lineRow = page.getByPlaceholder('Description of product...').locator('xpath=ancestor::tr');
    await page.getByPlaceholder('Description of product...').fill('Advisory service');
    await page.getByPlaceholder('SKU').fill('ADV-1');
    await lineRow.locator('input[type="number"]').nth(1).fill('250');

    // Mark invoice as paid on create form
    const paidToggle = page.getByLabel('Mark invoice as paid');
    await expect(paidToggle).not.toBeChecked();
    await paidToggle.check();
    await expect(paidToggle).toBeChecked();

    await page.getByRole('button', { name: 'Save', exact: true }).click();

    const createCalls = callsTo(calls, 'POST', '/invoices/excl-customer');
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].body.isPaid).toBe(true);
  });

  test('invoice edit screen allows marking a CLEARED invoice as paid immediately', async ({ page }) => {
    let invoice = makeInvoice({
      _id: 'inv-cleared-edit',
      invoiceNumber: 'INV-2026-000601',
      status: 'CLEARED',
      isPaid: false,
    });

    const calls = await mockBackend(page, {
      routes: [
        { method: 'GET', match: (p) => p.endsWith('/currencies'), respond: () => ok(CURRENCIES) },
        { method: 'GET', match: (p) => p.endsWith('/customers'), respond: () => ok([CUSTOMER]) },
        { method: 'GET', match: (p) => p.endsWith('/invoices/inv-cleared-edit'), respond: () => ok(invoice) },
        {
          method: 'PATCH',
          match: (p) => p.endsWith('/invoices/inv-cleared-edit/paid'),
          respond: (call) => {
            invoice = {
              ...invoice,
              isPaid: call.body.isPaid,
              paidAt: call.body.isPaid ? '2026-12-02T15:00:00.000Z' : null,
            };
            return ok(invoice);
          },
        },
      ],
    });

    await signIn(page);
    await page.goto('/invoices/inv-cleared-edit');

    // CLEARED invoice hides Save and Print Proforma, but allows toggling Mark invoice as paid
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Print Proforma' })).toHaveCount(0);

    const paidToggle = page.getByLabel('Mark invoice as paid');
    await expect(paidToggle).toBeEnabled();
    await expect(paidToggle).not.toBeChecked();

    await paidToggle.check();

    expect(callsTo(calls, 'PATCH', '/invoices/inv-cleared-edit/paid')[0].body).toEqual({ isPaid: true });
    await expect(paidToggle).toBeChecked();
    await expect(page.getByText('Settled on 2026-12-02')).toBeVisible();
  });
});
