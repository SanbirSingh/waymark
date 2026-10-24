import type { ReactNode } from 'react';
import type { AiText as AiTextValue } from '@shared/api';

export interface AiTextProps {
  text: AiTextValue | string;
  as?: 'p' | 'span' | 'h3';
  className?: string;
}

/** AI-worded text. No decoration; fallback text renders identically. Source is only a data attribute (dev inspection). */
export function AiText({ text, as: Tag = 'p', className }: AiTextProps): ReactNode {
  const value = typeof text === 'string' ? { text, source: 'fallback' as const } : text;
  return <Tag className={className} data-wording={value.source === 'fallback' ? 'template' : 'ai'}>{value.text}</Tag>;
}
