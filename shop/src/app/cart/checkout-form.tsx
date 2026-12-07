'use client';

import { useActionState, useState } from 'react';

import { formatHold } from '@/lib/format';

import { checkout, type CheckoutState } from './actions';

const initial: CheckoutState = {
  error: null,
  values: { name: '', email: '', paymentMethod: '', address: '', note: '' },
};

export function CheckoutForm({
  methods,
  holdHours,
  pickupDetails,
}: {
  methods: ('transfer' | 'pickup')[];
  holdHours: number;
  pickupDetails: string | null;
}) {
  const [state, action, pending] = useActionState(checkout, initial);
  const [method, setMethod] = useState(state.values.paymentMethod || methods[0]!);

  return (
    <form action={action}>
      <div className="field">
        <label htmlFor="name">Name</label>
        <input id="name" name="name" type="text" autoComplete="name" required maxLength={100} defaultValue={state.values.name} />
      </div>
      <div className="field">
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" autoComplete="email" required maxLength={254} defaultValue={state.values.email} />
        <p className="hint">Only for questions about this order.</p>
      </div>

      <fieldset>
        <legend>Payment</legend>
        {methods.includes('transfer') && (
          <label className="choice">
            <input
              type="radio"
              name="paymentMethod"
              value="transfer"
              checked={method === 'transfer'}
              onChange={() => setMethod('transfer')}
            />
            <span>
              <strong>Bank transfer, then we ship</strong>
              <span className="muted small">You get the bank details on the next page.</span>
            </span>
          </label>
        )}
        {methods.includes('pickup') && (
          <label className="choice">
            <input type="radio" name="paymentMethod" value="pickup" checked={method === 'pickup'} onChange={() => setMethod('pickup')} />
            <span>
              <strong>Pay when you pick it up</strong>
              <span className="muted small pre-line">{pickupDetails}</span>
            </span>
          </label>
        )}
      </fieldset>

      {method === 'transfer' && (
        <div className="field" style={{ marginTop: 16 }}>
          <label htmlFor="address">Shipping address</label>
          <textarea
            id="address"
            name="address"
            autoComplete="street-address"
            required
            maxLength={500}
            rows={3}
            defaultValue={state.values.address}
          />
        </div>
      )}
      <div className="field" style={{ marginTop: 16 }}>
        <label htmlFor="note">Note (optional)</label>
        <textarea id="note" name="note" maxLength={1000} rows={2} defaultValue={state.values.note} />
      </div>

      {state.error && (
        <p className="error" role="alert">
          {state.error}
        </p>
      )}
      <button type="submit" className="primary wide" style={{ marginTop: 20 }} disabled={pending}>
        {pending ? 'Placing your order…' : 'Place order'}
      </button>
      {holdHours > 0 && (
        <p className="hint" style={{ textAlign: 'center' }}>
          {method === 'pickup'
            ? `We set your items aside for ${formatHold(holdHours)}.`
            : `We hold your items for ${formatHold(holdHours)} while your payment arrives.`}
        </p>
      )}
    </form>
  );
}
