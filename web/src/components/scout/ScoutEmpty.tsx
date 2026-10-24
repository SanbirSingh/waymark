import type { ReactNode } from 'react';
import { Chip } from '../ui';
import { ScoutMark } from './ScoutMark';

export function ScoutEmpty({ starters, onAsk }: { starters: string[]; onAsk: (text: string) => void }): ReactNode {
  return (
    <div className="flex flex-col items-center gap-6 pt-16 text-center">
      <ScoutMark size="size-20" iconSize={36} />
      <h2 className="text-2xl font-bold tracking-tight">Ask about your money.</h2>
      {starters.length > 0 ? (
        <ul aria-label="Question ideas" className="flex flex-wrap justify-center gap-2">
          {starters.slice(0, 4).map((q) => (
            <li key={q}><Chip onClick={() => onAsk(q)}>{q}</Chip></li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
