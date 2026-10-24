import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { toApiError, useApi } from '../hooks/useApi';
import { useRequiredUserId } from '../hooks/useCurrentUser';
import { lifeStageLabel, money, shortDate } from '../lib/format';
import { AiText } from '../components/AiText';
import { Block, Button, Pill, Skeleton, inputClass } from '../components/ui';
import { ErrorState } from '../components/States';
import { useToast } from '../components/Toast';

export function Understanding(): ReactNode {
  const userId = useRequiredUserId();
  const navigate = useNavigate();
  const toast = useToast();
  const data = useApi(() => api.getUnderstanding(userId), [userId]);
  const [editing, setEditing] = useState<boolean>(false);
  const [text, setText] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);

  if (data.loading && !data.data) return <div className="space-y-3 pt-4"><Skeleton className="h-8 w-3/4" /><Skeleton className="h-28 w-full" /><Skeleton className="h-20 w-full" /></div>;
  if (data.error || !data.data) return <div className="pt-4"><ErrorState error={data.error ?? new Error('No data')} onRetry={data.reload} /></div>;
  const u = data.data;

  const save = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      const r = await api.setGoal(userId, { text: text.trim() });
      toast.show({ message: r.message });
      if (r.goal) { setEditing(false); data.reload(); }
    } catch (err) { toast.show({ message: toApiError(err).message }); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">What I understood</h1>
      <Block>
        <Pill tone="muted">{lifeStageLabel(u.lifeStage)}</Pill>
        <AiText text={u.summary} className="text-base leading-relaxed" />
        <dl className="divide-y divide-border">
          {u.keyFacts.map((f) => (
            <div key={f.label} className="flex justify-between gap-3 py-2 text-base"><dt className="text-muted">{f.label}</dt><dd className="money font-semibold">{f.value}</dd></div>
          ))}
        </dl>
      </Block>

      <Block>
        <h2 className="text-sm font-semibold text-muted">Your goal</h2>
        {u.goal ? (
          <p className="text-base">
            <span className="text-xl font-bold tracking-tight">{u.goal.label}</span>
            <span className="money block text-muted">{[u.goal.targetAmount !== null ? money(u.goal.targetAmount) : null, u.goal.targetDate ? `by ${shortDate(u.goal.targetDate)}` : null].filter(Boolean).join(' ')}</span>
          </p>
        ) : <p className="text-base text-muted">No goal yet. You can add one any time.</p>}
        {editing ? (
          <form onSubmit={(e) => void save(e)} className="space-y-2">
            <label htmlFor="goal-edit" className="sr-only">Describe your goal</label>
            <input id="goal-edit" className={inputClass} placeholder="Save $3,000 for a trip by June" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
            <div className="flex gap-2"><Button type="submit" className="flex-1" disabled={busy}>Save goal</Button><Button variant="secondary" className="flex-1" onClick={() => setEditing(false)}>Cancel</Button></div>
          </form>
        ) : <Button variant="secondary" onClick={() => { setText(u.goal?.sourceText ?? u.goal?.label ?? ''); setEditing(true); }}>Edit goal</Button>}
      </Block>

      <Button full className="min-h-14 text-lg" onClick={() => navigate('/', { replace: true })}>Looks right, take me home</Button>
    </div>
  );
}
