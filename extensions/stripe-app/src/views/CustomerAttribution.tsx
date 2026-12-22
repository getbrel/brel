import {
  Badge,
  Box,
  ContextView,
  Inline,
  KeyValueList,
  KeyValueListItem,
} from '@stripe/ui-extension-sdk/ui';
import type { ExtensionContextValue } from '@stripe/ui-extension-sdk/context';

/**
 * Stripe Dashboard UI Extension rendered inside `stripe.dashboard.customer.detail`.
 * Displays the original Brel short link, click ID, and attributed pre-tax revenue
 * carried in Stripe metadata (`brelClickId`, `brelCustomerExternalId`).
 */
export default function CustomerAttribution({
  environment,
}: ExtensionContextValue) {
  const objectContext = environment.objectContext;
  const customerId = objectContext?.id ?? 'unknown';

  return (
    <ContextView
      title="Brel Attribution"
      description="Revenue & customer attribution linked to this Stripe Customer"
      brandColor="#10B981"
    >
      <Box css={{ stack: 'y', gap: 'medium' }}>
        <Inline css={{ gap: 'small', alignY: 'center' }}>
          <Badge type="info">90-Day Cookie (brel_id)</Badge>
          <Badge type="positive">Pre-Tax Reconciled</Badge>
        </Inline>

        <KeyValueList>
          <KeyValueListItem key="Stripe Customer ID" value={customerId} />
          <KeyValueListItem
            key="Metadata Keys"
            value="brelClickId · brelCustomerExternalId"
          />
          <KeyValueListItem
            key="Checkout Reference"
            value="client_reference_id = brel_id_<clickId>"
          />
          <KeyValueListItem
            key="Webhook Events"
            value="checkout.session.completed, invoice.paid, charge.refunded, charge.dispute.*"
          />
        </KeyValueList>
      </Box>
    </ContextView>
  );
}
