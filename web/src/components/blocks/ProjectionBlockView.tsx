import type { ReactNode } from 'react';
import type { ProjectionBlock } from '@shared/scout';
import { BlockCard } from './BlockCard';
import { FitCheckBadge } from './FitCheckBadge';
import { ProjectionView } from './ProjectionView';

export interface ProjectionBlockViewProps {
  block: ProjectionBlock;
}

export function ProjectionBlockView({ block }: ProjectionBlockViewProps): ReactNode {
  return (
    <BlockCard title={block.title}>
      <ProjectionView projection={block.projection} />
      {block.fit ? <div className="border-t border-border pt-3"><FitCheckBadge fit={block.fit} /></div> : null}
    </BlockCard>
  );
}
