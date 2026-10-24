import { useState } from 'react';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { useCurrentUser } from './hooks/useCurrentUser';
import { Welcome } from './screens/Welcome';
import { NotFound } from './screens/NotFound';
import { Onboarding } from './screens/Onboarding';
import { Understanding } from './screens/Understanding';
import { Home } from './screens/Home';
import { Add } from './screens/Add';
import { Plan } from './screens/Plan';
import { Pulse } from './screens/Pulse';
import { Me } from './screens/Me';
import { StrategyDetail } from './screens/StrategyDetail';
import { PulseDetail } from './screens/PulseDetail';
import { Scout } from './screens/Scout';
import { Trends } from './screens/Trends';
import { AccountPage } from './screens/AccountPage';
import { PlanBuilder } from './screens/PlanBuilder';
import { GoalPage } from './screens/GoalPage';
import { Gallery } from './dev/Gallery';

export function App(): ReactNode {
  const { userId } = useCurrentUser();
  // Switching person always lands on Home, so a detail route never asks for the old person's ids as the new one.
  const [seen, setSeen] = useState<string | null>(userId);
  if (seen !== userId) { setSeen(userId); return <Navigate to={userId ? '/' : '/welcome'} replace />; }
  return (
    <Routes>
      {import.meta.env.DEV ? <Route path="/dev/gallery" element={<Gallery />} /> : null}
      <Route element={<AppShell tabs={false} />}>
        <Route path="/welcome" element={<Welcome />} />
        <Route path="/onboarding" element={<Onboarding />} />
        <Route path="/understanding" element={userId ? <Understanding /> : <Welcome />} />
      </Route>
      <Route element={<AppShell tabs />}>
        <Route path="/" element={userId ? <Home /> : <Welcome />} />
        <Route path="/add" element={userId ? <Add /> : <Welcome />} />
        <Route path="/plan" element={userId ? <Plan /> : <Welcome />} />
        <Route path="/plan/new" element={userId ? <PlanBuilder /> : <Welcome />} />
        <Route path="/plan/goal/:goalId" element={userId ? <GoalPage /> : <Welcome />} />
        <Route path="/plan/:strategyId" element={userId ? <StrategyDetail /> : <Welcome />} />
        <Route path="/pulse" element={userId ? <Pulse /> : <Welcome />} />
        <Route path="/pulse/:pulseId" element={userId ? <PulseDetail /> : <Welcome />} />
        <Route path="/accounts/:accountId" element={userId ? <AccountPage /> : <Welcome />} />
        <Route path="/trends" element={userId ? <Trends /> : <Welcome />} />
        <Route path="/scout" element={userId ? <Scout /> : <Welcome />} />
        <Route path="/me" element={userId ? <Me /> : <Welcome />} />
        <Route path="*" element={userId ? <NotFound /> : <Welcome />} />
      </Route>
    </Routes>
  );
}
