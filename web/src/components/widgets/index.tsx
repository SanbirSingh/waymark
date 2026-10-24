import type { ReactNode } from 'react';
import type { DashboardResponse } from '@shared/api';
import { SavingsGoal } from './SavingsGoal';
import { EmergencyFund } from './EmergencyFund';
import { SpendingInsight } from './SpendingInsight';
import { TfsaFhsa } from './TfsaFhsa';
import { PeerComparison } from './PeerComparison';
import { EconomyContext } from './EconomyContext';

type DashboardWidget = DashboardResponse['widgets'][number];

/** Renders one widget by `kind`. Uses the AI headline when present, else the deterministic one. */
export function Widget({ widget }: { widget: DashboardWidget }): ReactNode {
  const headline = widget.aiHeadline ?? widget.headline;
  const d = widget.data;
  switch (d.kind) {
    case 'savings_goal': return <SavingsGoal data={d} headline={headline} />;
    case 'emergency_fund': return <EmergencyFund data={d} headline={headline} />;
    case 'spending_insight': return <SpendingInsight data={d} headline={headline} />;
    case 'tfsa_fhsa': return <TfsaFhsa data={d} headline={headline} />;
    case 'peer_comparison': return <PeerComparison data={d} headline={headline} />;
    case 'economy_context': return <EconomyContext data={d} headline={headline} />;
  }
}
