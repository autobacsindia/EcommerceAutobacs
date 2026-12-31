# WhatsApp order-update templates (Waplify)

The website sends these WhatsApp messages next to the matching customer email.
WhatsApp only allows a business to message a customer first with a **template that
Meta has approved**, so each one below has to exist, approved, in
**Waplify → Templates** with **exactly** this name.

## First: check what is already there

Nine of these were already approved at Meta on 24 Nov 2026 for the same number
(+91 98954 13505). If Waplify shows them under **Templates** as **Approved**, do
not submit them again — only submit the ones that are missing (at least the new
ones, #10 to #17).

If Meta makes you use a different name (for example it adds `_v2`), tell the team
the new name; it is set in Railway as the variable shown next to each template.

## Rules for every template

- **Category: Utility** — check this before Submit (Meta may suggest Marketing).
  Utility = an update about an order the customer placed. No offers, no "shop now".
- **Language: English** (code `en`), not "English (US)".
- Header: none · Footer: none · Buttons: none.
- Body: paste the text exactly. The `₹` sign is in the text; the website fills in
  only the number.
- Meta asks for a **sample** for each `{{n}}` — use the samples shown.
- The website fills `{{1}}`, `{{2}}`… **in this order**. Changing the order of the
  variables in the text sends customers the wrong values in the wrong places.

---

## 1. `order_confirmed_v2` — order confirmed / order summary
Sent: when payment is confirmed (with the order summary email).
Railway name (only if renamed): `WHATSAPP_TEMPLATE_ORDER_CONFIRMED`
```
Hi {{1}}, we have received your payment of ₹{{2}} and your Autobacs India order {{3}} is confirmed. View your order here: {{4}}

We will message you again when it ships.
```
Samples: {{1}} Asha · {{2}} 2,499 · {{3}} AB-1A2B3C4D · {{4}} https://autobacsindia.com/track

## 2. `order_shipped` — dispatched, with tracking
Sent: when each parcel ships.
Railway name: `WHATSAPP_TEMPLATE_ORDER_SHIPPED`
```
Hi {{1}}, your Autobacs India order {{2}} has been shipped with {{3}}. Tracking number: {{4}}. Track your parcel here: {{5}}

We will message you again when it is out for delivery.
```
Samples: Asha · AB-1A2B3C4D · Delhivery · 1234567890 · https://autobacsindia.com/track

## 3. `order_out_for_delivery`
Sent: when the courier marks a parcel out for delivery.
Railway name: `WHATSAPP_TEMPLATE_OUT_FOR_DELIVERY`
```
Hi {{1}}, your Autobacs India order {{2}} is out for delivery today. Please keep your phone handy so the courier can reach you.
```
Samples: Asha · AB-1A2B3C4D

## 4. `order_delivery_failed` — delivery attempt failed / delayed
Sent: when the courier could not deliver.
Railway name: `WHATSAPP_TEMPLATE_DELIVERY_FAILED`
```
Hi {{1}}, the courier could not deliver your order {{2}} today. They will try again soon. You can check the latest status here: {{3}}

Thank you for your patience.
```
Samples: Asha · AB-1A2B3C4D · https://autobacsindia.com/track

## 5. `order_delivered`
Sent: when each parcel is delivered.
Railway name: `WHATSAPP_TEMPLATE_ORDER_DELIVERED`
```
Hi {{1}}, your Autobacs India order {{2}} has been delivered. If anything is not right with your order, contact us here: {{3}}

This is an automatic update about your order.
```
Samples: Asha · AB-1A2B3C4D · https://autobacsindia.com/contact

## 6. `order_cancelled`
Sent: when the order is cancelled.
Railway name: `WHATSAPP_TEMPLATE_ORDER_CANCELLED`
```
Hi {{1}}, your Autobacs India order {{2}} has been cancelled. Reason: {{3}}. If you paid online, we will send your refund details in a separate message.
```
Samples: Asha · AB-1A2B3C4D · Changed my mind

## 7. `payment_failed`
Sent: 30 minutes after a failed online payment, only if the customer has not paid since.
Railway name: `WHATSAPP_TEMPLATE_PAYMENT_FAILED`
```
Hi {{1}}, the payment for your Autobacs India order {{2}} did not go through. You can try again here: {{3}}

If any amount was deducted, your bank will return it automatically within a few working days.
```
Samples: Asha · AB-1A2B3C4D · https://autobacsindia.com

## 8. `refund_started`
Sent: when a refund is started.
Railway name: `WHATSAPP_TEMPLATE_REFUND_STARTED`
```
Hi {{1}}, we have started a refund of ₹{{2}} for your order {{3}}. It usually reaches your original payment method within 5 to 7 working days.
```
Samples: Asha · 2,499 · AB-1A2B3C4D

## 9. `refund_processed`
Sent: when the bank confirms the refund.
Railway name: `WHATSAPP_TEMPLATE_REFUND_PROCESSED`
```
Hi {{1}}, your refund of ₹{{2}} for order {{3}} has been processed to your original payment method. Depending on your bank, it may take a few days to show in your account.
```
Samples: Asha · 2,499 · AB-1A2B3C4D

## 10. `extra_payment_received` — NEW (extra-charge receipt)
Sent: when the customer pays an extra charge on an order (with the receipt email).
Railway name: `WHATSAPP_TEMPLATE_EXTRA_PAYMENT_RECEIVED`
```
Hi {{1}}, we have received your payment of ₹{{2}} for your Autobacs India order {{3}}. This payment was for: {{4}}. Your receipt has been sent to your email.
```
Samples: Asha · 1,200 · AB-1A2B3C4D · Fitting charges

## 11. `gst_invoice_sent` — NEW (GST invoice ready)
Sent: after the GST invoice email has gone to the customer.
Railway name: `WHATSAPP_TEMPLATE_GST_INVOICE_SENT`
```
Hi {{1}}, your GST invoice {{2}} for Autobacs India order {{3}} has been sent to your email. Please check your inbox, including the spam folder.
```
Samples: Asha · INV-2026-0142 · AB-1A2B3C4D

---

## Optional: progress updates (only if you want them)

These four stay silent until they are approved **and** their Railway variable is set
(there is no default name on purpose). Same rules as above.

| Name | Railway variable | Variables, in order |
|---|---|---|
| `order_preparing` | `WHATSAPP_TEMPLATE_ORDER_PREPARING` | name · order no. · order link |
| `order_packed` | `WHATSAPP_TEMPLATE_ORDER_PACKED` | name · order no. · order link |
| `order_courier_booked` | `WHATSAPP_TEMPLATE_COURIER_BOOKED` | name · order no. · courier · tracking no. · tracking link |
| `order_still_on_it` | `WHATSAPP_TEMPLATE_STILL_ON_IT` | name · order no. · where it is (one line) · order link |

## Returns — NEW (six messages, one per return email)

Same rules as above (Utility, English, no header/footer/buttons). Sent beside the
matching return email, only if the customer ticked WhatsApp updates on that order.
"Received at the warehouse" has no message — it has no email either.

### 12. `return_request_received` — return request received
Railway name: `WHATSAPP_TEMPLATE_RETURN_RECEIVED`
```
Hi {{1}}, we have received your return request for Autobacs India order {{2}}. Our team will review it and message you with the decision.
```
Samples: Asha · AB-1A2B3C4D

### 13. `return_approved`
Railway name: `WHATSAPP_TEMPLATE_RETURN_APPROVED`
```
Hi {{1}}, your return for Autobacs India order {{2}} has been approved. We will arrange the pickup and send you the courier details. Please keep the item in its original packaging with all accessories.
```
Samples: Asha · AB-1A2B3C4D

### 14. `return_pickup_booked` — pickup arranged
Sent again if the AWB is corrected.
Railway name: `WHATSAPP_TEMPLATE_RETURN_PICKUP_BOOKED`
```
Hi {{1}}, we have booked the return pickup for your Autobacs India order {{2}} with {{3}}. Tracking number: {{4}}. Please hand the item to the courier when they arrive.
```
Samples: Asha · AB-1A2B3C4D · Delhivery · 1234567890

### 15. `return_not_approved` — return rejected
Railway name: `WHATSAPP_TEMPLATE_RETURN_REJECTED`
```
Hi {{1}}, we are sorry, your return request for Autobacs India order {{2}} could not be approved. Reason: {{3}}. If you have questions, reply to our email and we will help.
```
Samples: Asha · AB-1A2B3C4D · The item has been used

### 16. `return_cancelled` — pickup failed twice, return cancelled
Railway name: `WHATSAPP_TEMPLATE_RETURN_CANCELLED`
```
Hi {{1}}, our courier tried twice to collect the return for your Autobacs India order {{2}} and could not, so the request has been cancelled. If you still want to return the item, contact us here: {{3}}

We will set it up again.
```
Samples: Asha · AB-1A2B3C4D · https://autobacsindia.com/contact

### 17. `return_refunded` — refund for a returned item
`{{4}}` is "to your original payment method", or "by UPI" / "by bank transfer" / "by cash"
for a refund paid outside the website.
Railway name: `WHATSAPP_TEMPLATE_RETURN_REFUNDED`
```
Hi {{1}}, we have refunded ₹{{2}} for the item you returned from Autobacs India order {{3}}, {{4}}. Depending on your bank, it may take a few days to show in your account.
```
Samples: Asha · 2,499 · AB-1A2B3C4D · to your original payment method

## Drafts — DO NOT SUBMIT YET (where an order ships from)

Drafted 23 Dec 2026. Nothing here is submitted to Waplify or Meta. They wait for
Procurement's approval, Sachin's sign-off and the owner's yes. Until then WhatsApp says
nothing new; the email, app alert and order page do the job once the feature is on.

### 18. `order_ships_from` — our team confirmed the city
Sent: about 5 minutes after Procurement confirms where the order ships from, and again
only if that place changes. The same text works for the first message and for a change.
Railway name: `WHATSAPP_TEMPLATE_SHIPS_FROM` (no default: silent until it is set)
```
Hi {{1}}, here is where your Autobacs India order {{2}} is shipping from.

Ships from: {{3}}
Ships to: {{4}}

See your order here: {{5}}

We will message you again when it ships.
```
Samples: Asha · AB-1A2B3C4D · Partner warehouse, Delhi · Kochi, Kerala · https://autobacsindia.com/track

`{{3}}` is only ever a city, never a supplier's name.

### 19. `order_confirmed_v3` — replaces #1 when the feature goes live
Same four variables in the same order as #1, plus one fixed sentence.
Railway name: set `WHATSAPP_TEMPLATE_ORDER_CONFIRMED=order_confirmed_v3` on the day the
feature is switched on (and back to `order_confirmed_v2` if it is switched off).
```
Hi {{1}}, we have received your payment of ₹{{2}} and your Autobacs India order {{3}} is confirmed. View your order here: {{4}}

Your order ships through our nationwide warehouse network. We will message you again when it ships.
```
Samples: Asha · 2,499 · AB-1A2B3C4D · https://autobacsindia.com/track

### 20. `order_no_extra_payment` — do not pay the delivery agent
Sent: once per order, just before delivery, only to customers who owe us nothing.
Railway name: `WHATSAPP_TEMPLATE_NO_EXTRA_PAYMENT` (no default: silent until it is set).
Also needs `CUSTOMER_NO_EXTRA_PAYMENT` to hold a start date.
```
Hi {{1}}, your Autobacs India order {{2}} is on its way to you.

The shipping charges have already been paid by Autobacs India. Please do not pay anything extra to the delivery agent when your order arrives.

If the delivery agent asks for money, please call or WhatsApp us immediately on {{3}}. We will help you.
```
Samples: Asha · AB-1A2B3C4D · +91 98954 13505

## Ready to submit

### 21. `order_delivered_v2` — delivered, with the fitting suggestion
Asked for by the owner, 27 Dec 2026. #5 plus one fixed sentence; same three variables.
Category: Utility. Language: English. If Meta suggests Marketing, do not accept it: tell
the developer. Until it is approved **and** named in Railway, #5 keeps going out.
Sent: when the last parcel of an order is delivered. Earlier parcels of a split order, and
orders where we do the fitting ourselves, still get #5, so keep #5 approved.
Railway name: `WHATSAPP_TEMPLATE_DELIVERED_FITTING` (no default)
```
Hi {{1}}, your Autobacs India order {{2}} has been delivered. We highly recommend having your parts fitted by a qualified and reputed garage.

If anything is not right with your order, contact us here: {{3}}

This is an automatic update about your order.
```
Samples: Asha · AB-1A2B3C4D · https://autobacsindia.com/contact

## Drafts — DO NOT SUBMIT YET (installation date)

Asked for by the owner, 30 Dec 2026. The owner reads the wording first. After Meta approves
them the developer still has to connect them; until then the installation email goes out on
its own (switch `installer-customer-messages`, off to start with).
Category: Utility. Language: English. The place and the installer are each one line: Meta
refuses line breaks inside a variable.

### 22. `installation_confirmed` — the customer and the installer agreed on a date
Sent: once per order, after both have said yes.
```
Hi {{1}}, the installation for your Autobacs India order {{2}} is confirmed for {{3}}.

We are arranging delivery of your product to the installer. Please bring your vehicle to this address on the day: {{4}}

Installer: {{5}}

If this date does not suit you, please reply to this message before the day.
```
Samples: Asha · AB-1A2B3C4D · 4 Jan 2027 · Made Up Auto Works, 4 Sample Road, Kochi · Made Up Auto Works, 98470 00000

### 23. `installation_changed` — the date, place or installer changed
Sent: only if one of these changes after #22 went out.
```
Hi {{1}}, the installation details for your Autobacs India order {{2}} have changed. Please use these details, not the earlier ones.

Date: {{3}}
Bring your vehicle to: {{4}}
Installer: {{5}}

If this does not suit you, please reply to this message before the day.
```
Samples: as #22

### 24. `missed_call_reply` — a customer rang and their salesperson could not pick up
Sent: at most once in 12 hours per customer, only for a customer who already has a salesperson.
Switches: `CALL_BUSY_TEXT=on` and `WHATSAPP_TEMPLATE_MISSED_CALL`.
```
Hi {{1}}, we missed your call to Autobacs India. {{2}} looks after you and will call you back.

You can also reply to this message with your question.
```
Samples: Asha · Rahul

## Not on WhatsApp (yet)

The "delivery details changed" email has no WhatsApp message yet.
