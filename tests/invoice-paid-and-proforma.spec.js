import { test, expect } from '@playwright/test';
import { mockBackend, signIn, ok, callsTo } from './support/mock-backend';

/**
 * Paid status (list and form) and when a proforma can be printed.
 * Paid status changes go through PATCH /invoices/:id/paid only; a proforma is
 * offered until the invoice is sent to ZATCA, and never for credit/debit notes.
 */

// The settled date is shown in the user's timezone: pin one for determinism.
test.use({ timezoneId: 'Asia/Riyadh' });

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

const READ_ONLY_USER = {
  id: 'u2',
  email: 'viewer@example.com',
  username: 'viewer',
  isAdmin: false,
  permissions: { invoice: { create: false, read: true, update: false, delete: false } },
};

const CLEARANCE_RECORD = {
  invoiceXml: '<Invoice/>',
  zatcaResponse: { clearanceStatus: 'CLEARED' },
  processedAt: '2026-12-02T10:05:00.000Z',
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
const serverError = () => ({
  status: 500,
  contentType: 'application/json',
  body: JSON.stringify({ success: false, message: 'boom', status_code: 500 }),
});
const toasts = (page) => page.locator('.toast__message');
const listRow = (page, number) => page.getByRole('row', { name: new RegExp(number) });
const paidControl = (page, number) =>
  listRow(page, number).getByRole('checkbox', { name: `Paid status for ${number}` });
const listGets = (calls) => calls.filter((c) => c.method === 'GET' && c.path.endsWith('/invoices'));

/** The invoice list over `rows`; PATCH /:id/paid updates the row (unless `paidRespond` answers it). */
async function openList(page, rows, { user, paidRespond } = {}) {
  let current = rows;
  const calls = await mockBackend(page, {
    user,
    routes: [
      {
        method: 'GET',
        match: (p) => p.endsWith('/invoices'),
        respond: (call) => {
          const isPaid = call.query.get('isPaid');
          const filtered =
            isPaid === 'true' ? current.filter((r) => r.isPaid) : isPaid === 'false' ? current.filter((r) => !r.isPaid) : current;
          return page1(filtered);
        },
      },
      {
        method: 'PATCH',
        match: (p) => /\/invoices\/[^/]+\/paid$/.test(p),
        respond: async (call) => {
          const id = call.path.split('/').at(-2);
          if (paidRespond) {
            const custom = await paidRespond(call, id);
            if (custom) return custom;
          }
          current = current.map((r) =>
            r._id === id ? { ...r, isPaid: call.body.isPaid, paidAt: call.body.isPaid ? '2026-12-02T12:00:00.000Z' : null } : r
          );
          return ok(current.find((r) => r._id === id));
        },
      },
    ],
  });
  await signIn(page);
  await page.goto('/invoices');
  await expect(listRow(page, rows[0].invoiceNumber)).toBeVisible();
  return calls;
}

test.describe('Invoice list: paid status', () => {
  test('marks and unmarks a CLEARED invoice in place, without reloading the table', async ({ page }) => {
    const calls = await openList(page, [
      makeInvoice({ _id: 'inv-cleared', invoiceNumber: 'INV-2026-000503', status: 'CLEARED', clearance: CLEARANCE_RECORD }),
    ]);
    const getsBefore = listGets(calls).length;
    const control = paidControl(page, 'INV-2026-000503');

    await expect(control).toHaveAttribute('aria-checked', 'false');
    await control.click();
    await expect(page).toHaveURL(/\/invoices$/);
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/inv-cleared/paid').length).toBe(1);
    expect(callsTo(calls, 'PATCH', '/invoices/inv-cleared/paid')[0].body).toEqual({ isPaid: true });
    await expect(control).toHaveAttribute('aria-checked', 'true');
    await expect(listRow(page, 'INV-2026-000503').getByText('Paid', { exact: true })).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'Invoice marked as paid!' })).toBeVisible();

    // Un-mark
    await control.click();
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/inv-cleared/paid').length).toBe(2);
    expect(callsTo(calls, 'PATCH', '/invoices/inv-cleared/paid')[1].body).toEqual({ isPaid: false });
    await expect(control).toHaveAttribute('aria-checked', 'false');
    await expect(listRow(page, 'INV-2026-000503').getByText('Unpaid', { exact: true })).toBeVisible();

    // The table was never reloaded (no refetch, no loading state) and keeps focus.
    expect(listGets(calls).length).toBe(getsBefore);
    await expect(page.getByText('Loading Invoices...')).toHaveCount(0);
    await expect(control).toBeFocused();
  });

  test('a failed update leaves the row unchanged and shows one error', async ({ page }) => {
    const calls = await openList(page, [makeInvoice({ _id: 'inv-a', invoiceNumber: 'INV-2026-000511' })], {
      paidRespond: () => serverError(),
    });
    const control = paidControl(page, 'INV-2026-000511');

    await control.click();
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/inv-a/paid').length).toBe(1);
    await expect(toasts(page).filter({ hasText: 'Server error. Please try again later.' })).toBeVisible();
    await expect(control).toHaveAttribute('aria-checked', 'false');
    await expect(control).toBeEnabled();
    await expect(listRow(page, 'INV-2026-000511').getByText('Unpaid', { exact: true })).toBeVisible();
    await expect(toasts(page).filter({ hasText: 'Failed to update invoice payment status' })).toHaveCount(0);
  });

  test('another row can be toggled while one update is still in flight', async ({ page }) => {
    let releaseA;
    const gateA = new Promise((resolve) => {
      releaseA = resolve;
    });
    const calls = await openList(
      page,
      [
        makeInvoice({ _id: 'inv-a', invoiceNumber: 'INV-2026-000521' }),
        makeInvoice({ _id: 'inv-b', invoiceNumber: 'INV-2026-000522' }),
      ],
      {
        paidRespond: async (_call, id) => {
          if (id === 'inv-a') await gateA;
          return null; // default handling
        },
      }
    );
    const controlA = paidControl(page, 'INV-2026-000521');
    const controlB = paidControl(page, 'INV-2026-000522');

    await controlA.click();
    // Optimistic: shows paid at once; disabled only while its own request runs.
    await expect(controlA).toHaveAttribute('aria-checked', 'true');
    await expect(controlA).toBeDisabled();
    await expect(controlB).toBeEnabled();

    await controlB.click();
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/inv-b/paid').length).toBe(1);
    await expect(controlB).toHaveAttribute('aria-checked', 'true');
    await expect(controlA).toBeDisabled();

    releaseA();
    await expect(controlA).toBeEnabled();
    await expect(controlA).toHaveAttribute('aria-checked', 'true');
    expect(callsTo(calls, 'PATCH', '/invoices/inv-a/paid')).toHaveLength(1);
  });

  test('users without invoice:update see a read-only pill', async ({ page }) => {
    await openList(page, [makeInvoice({ _id: 'inv-p', invoiceNumber: 'INV-2026-000531', isPaid: true })], {
      user: READ_ONLY_USER,
    });
    const row = listRow(page, 'INV-2026-000531');
    await expect(row.getByText('Paid', { exact: true })).toBeVisible();
    await expect(row.getByRole('checkbox', { name: /Paid status/ })).toHaveCount(0);
  });

  test('the Payment Status filter asks the server for isPaid=true', async ({ page }) => {
    const calls = await openList(page, [
      makeInvoice({ _id: 'inv-unpaid', invoiceNumber: 'INV-2026-000541', isPaid: false }),
      makeInvoice({ _id: 'inv-paid', invoiceNumber: 'INV-2026-000542', isPaid: true }),
    ]);

    await page.getByRole('button', { name: /Filters/ }).click();
    await page.getByLabel('Payment Status').selectOption('true');
    await page.getByRole('button', { name: 'Apply' }).click();

    await expect.poll(() => listGets(calls).some((c) => c.query.get('isPaid') === 'true')).toBe(true);
    await expect(listRow(page, 'INV-2026-000542')).toBeVisible();
    await expect(listRow(page, 'INV-2026-000541')).toHaveCount(0);
  });

  test('sorting by Invoice Paid sends sortBy and sortOrder', async ({ page }) => {
    const calls = await openList(page, [makeInvoice({ _id: 'inv-s', invoiceNumber: 'INV-2026-000551' })]);
    const header = page.getByRole('columnheader', { name: /Invoice Paid/ });
    const sortRequests = () =>
      listGets(calls)
        .filter((c) => c.query.get('sortBy') === 'isPaid')
        .map((c) => c.query.get('sortOrder'));

    // (The dev build's StrictMode may send each list request twice.)
    await header.click();
    await expect.poll(() => sortRequests().length).toBeGreaterThan(0);
    const first = sortRequests()[0];
    expect(['asc', 'desc']).toContain(first);

    await header.click();
    await expect.poll(() => sortRequests().includes(first === 'asc' ? 'desc' : 'asc')).toBe(true);
    // The old combined form ("isPaid:asc") is never sent.
    expect(listGets(calls).some((c) => (c.query.get('sortBy') || '').includes(':'))).toBe(false);
  });
});

test.describe('Invoice list: proforma', () => {
  test('is offered only until the invoice is sent to ZATCA, and never for notes', async ({ page }) => {
    const rows = [
      ['INV-2026-000601', { status: 'DRAFT' }, true],
      ['INV-2026-000602', { status: 'COMPLIANCE_COMPLETED' }, true],
      ['INV-2026-000603', { status: 'REJECTED' }, true], // rejected at the compliance check
      ['INV-2026-000604', { status: 'REJECTED', clearance: { ...CLEARANCE_RECORD, zatcaResponse: { clearanceStatus: 'NOT_CLEARED' } } }, false],
      ['INV-2026-000605', { status: 'COMPLIANCE_COMPLETED', isClearanceQueued: true }, false],
      ['INV-2026-000606', { status: 'PENDING_CLEARANCE' }, false],
      ['INV-2026-000607', { status: 'CLEARANCE_UNKNOWN' }, false],
      ['INV-2026-000608', { status: 'CLEARED', clearance: CLEARANCE_RECORD }, false],
      ['INV-2026-000609', { status: 'DRAFT', invoiceType: 'CREDIT_NOTE' }, false],
      ['INV-2026-000610', { status: 'DRAFT', invoiceType: 'DEBIT_NOTE' }, false],
    ];
    await openList(
      page,
      rows.map(([number, over], i) => makeInvoice({ _id: `inv-pf-${i}`, invoiceNumber: number, ...over }))
    );

    for (const [number, , offered] of rows) {
      const button = listRow(page, number).getByRole('button', { name: 'Print proforma invoice' });
      if (offered) await expect(button, `${number} offers a proforma`).toBeVisible();
      else await expect(button, `${number} offers no proforma`).toHaveCount(0);
    }
  });
});

/** The invoice form for a saved `invoice`; PATCH /paid and the update route are recorded. */
async function openForm(page, invoice, { paidRespond } = {}) {
  let current = invoice;
  const calls = await mockBackend(page, {
    routes: [
      { method: 'GET', match: (p) => p.endsWith('/currencies'), respond: () => ok(CURRENCIES) },
      { method: 'GET', match: (p) => p.endsWith('/customers'), respond: () => ok([CUSTOMER]) },
      { method: 'GET', match: (p) => p.endsWith(`/invoices/${invoice._id}`), respond: () => ok(current) },
      {
        method: 'PATCH',
        match: (p) => p.endsWith(`/invoices/${invoice._id}/paid`),
        respond: async (call) => {
          if (paidRespond) return paidRespond(call);
          current = { ...current, isPaid: call.body.isPaid, paidAt: call.body.isPaid ? '2026-12-02T22:30:00.000Z' : null };
          return ok(current);
        },
      },
      {
        method: 'PATCH',
        match: (p) => p.endsWith(`/invoices/excl-customer/${invoice._id}`),
        respond: (call) => ok({ ...current, ...call.body }),
      },
    ],
  });
  await signIn(page);
  await page.goto(`/invoices/${invoice._id}`);
  await expect(page.getByLabel('Mark invoice as paid')).toBeVisible();
  return calls;
}

test.describe('Invoice form: paid status', () => {
  test('a new invoice sends isPaid=true when checked', async ({ page }) => {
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
    await lineRow.locator('input[aria-label^="Price, line"]').fill('250');

    const paidToggle = page.getByLabel('Mark invoice as paid');
    await expect(paidToggle).not.toBeChecked();
    await paidToggle.check();
    await expect(paidToggle).toBeChecked();
    // Nothing is saved until the invoice is.
    expect(calls.filter((c) => c.path.endsWith('/paid'))).toHaveLength(0);

    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await expect.poll(() => callsTo(calls, 'POST', '/invoices/excl-customer').length).toBe(1);
    expect(callsTo(calls, 'POST', '/invoices/excl-customer')[0].body.isPaid).toBe(true);
  });

  test('a CLEARED invoice is marked paid at once; the date is in local time', async ({ page }) => {
    const calls = await openForm(
      page,
      makeInvoice({ _id: 'inv-cleared-edit', invoiceNumber: 'INV-2026-000701', status: 'CLEARED', clearance: CLEARANCE_RECORD })
    );

    await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Print Proforma' })).toHaveCount(0);

    const paidToggle = page.getByLabel('Mark invoice as paid');
    await expect(paidToggle).toBeEnabled();
    await expect(paidToggle).not.toBeChecked();
    await expect(page.getByRole('group', { name: 'Payment Status' })).toBeVisible();
    await expect(page.getByText('Saved immediately; ZATCA tax data is not changed.')).toBeVisible();

    // The field heading is not a label: clicking it changes nothing.
    await page.getByText('Payment Status', { exact: true }).click();
    await expect(paidToggle).not.toBeChecked();
    expect(callsTo(calls, 'PATCH', '/invoices/inv-cleared-edit/paid')).toHaveLength(0);

    await paidToggle.check();
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/inv-cleared-edit/paid').length).toBe(1);
    expect(callsTo(calls, 'PATCH', '/invoices/inv-cleared-edit/paid')[0].body).toEqual({ isPaid: true });
    await expect(paidToggle).toBeChecked();
    // 22:30 UTC on 2 Dec is 01:30 on 3 Dec in Riyadh.
    await expect(page.getByText('Settled on 2026-12-03.')).toBeVisible();
  });

  test('un-marking a paid invoice sends isPaid=false and drops the settled date', async ({ page }) => {
    const calls = await openForm(
      page,
      makeInvoice({ _id: 'inv-paid-edit', invoiceNumber: 'INV-2026-000702', status: 'CLEARED', isPaid: true, paidAt: '2026-12-01T09:00:00.000Z' })
    );
    const paidToggle = page.getByLabel('Mark invoice as paid');
    await expect(paidToggle).toBeChecked();
    await expect(page.getByText('Settled on 2026-12-01.')).toBeVisible();

    await paidToggle.uncheck();
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/inv-paid-edit/paid').length).toBe(1);
    expect(callsTo(calls, 'PATCH', '/invoices/inv-paid-edit/paid')[0].body).toEqual({ isPaid: false });
    await expect(paidToggle).not.toBeChecked();
    await expect(page.getByText(/Settled on/)).toHaveCount(0);
  });

  test('a failed update rolls the checkbox back and shows one error', async ({ page }) => {
    const calls = await openForm(page, makeInvoice({ _id: 'inv-fail-edit', invoiceNumber: 'INV-2026-000703', status: 'CLEARED' }), {
      paidRespond: () => serverError(),
    });
    const paidToggle = page.getByLabel('Mark invoice as paid');

    await paidToggle.click();
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/inv-fail-edit/paid').length).toBe(1);
    await expect(toasts(page).filter({ hasText: 'Server error. Please try again later.' })).toBeVisible();
    await expect(paidToggle).not.toBeChecked();
    await expect(paidToggle).toBeEnabled();
    await expect(toasts(page).filter({ hasText: 'Failed to update invoice payment status' })).toHaveCount(0);
  });

  test('saving an edited invoice never sends isPaid', async ({ page }) => {
    const calls = await openForm(page, makeInvoice({ _id: 'inv-draft-edit', invoiceNumber: 'INV-2026-000704', status: 'DRAFT' }));

    await page.getByLabel('Mark invoice as paid').check();
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/inv-draft-edit/paid').length).toBe(1);

    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => callsTo(calls, 'PATCH', '/invoices/excl-customer/inv-draft-edit').length).toBe(1);
    const body = callsTo(calls, 'PATCH', '/invoices/excl-customer/inv-draft-edit')[0].body;
    expect(body.referenceNumber).toBe('REF-501');
    expect('isPaid' in body).toBe(false);
  });
});

test.describe('Invoice form: proforma', () => {
  test('is offered for a draft', async ({ page }) => {
    await openForm(page, makeInvoice({ _id: 'inv-pf-draft', invoiceNumber: 'INV-2026-000801', status: 'DRAFT' }));
    await expect(page.getByRole('button', { name: 'Print Proforma' })).toBeVisible();
  });

  test('is not offered once the invoice was sent for clearance, even if rejected', async ({ page }) => {
    await openForm(
      page,
      makeInvoice({
        _id: 'inv-pf-rejected',
        invoiceNumber: 'INV-2026-000802',
        status: 'REJECTED',
        clearance: { ...CLEARANCE_RECORD, zatcaResponse: { clearanceStatus: 'NOT_CLEARED' } },
      })
    );
    await expect(page.getByRole('button', { name: 'Print Proforma' })).toHaveCount(0);
  });
});
