import { getApiUrl, defaultHeaders, handleNetworkError, HANDLED_RESPONSE_ERROR } from './api.config';

const InvoiceUpdatePaidRequest = (token, invoiceId, isPaid) => {
  const headers = {
    ...defaultHeaders,
    Authorization: `Bearer ${token}`,
  };

  return fetch(getApiUrl(`/invoices/${invoiceId}/paid`), {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ isPaid: Boolean(isPaid) }),
  })
    .then(async (res) => {
      if (!res.ok) {
        await handleNetworkError(res, 'Failed to update invoice payment status');
        const err = new Error('Failed to update invoice payment status');
        err[HANDLED_RESPONSE_ERROR] = true;
        throw err;
      }
      return res.json();
    })
    .catch((err) => {
      if (!err?.[HANDLED_RESPONSE_ERROR]) {
        handleNetworkError(err, 'Invoice payment status update request failed');
        // Already surfaced to the user: callers must not toast it again.
        if (err && typeof err === 'object') err[HANDLED_RESPONSE_ERROR] = true;
      }
      throw err;
    });
};

export default InvoiceUpdatePaidRequest;
