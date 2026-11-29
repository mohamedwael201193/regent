import type { ReactNode } from 'react';
import { Tag } from './bits';
import type { TagKind } from '../lib/labels';

export function GrantCard({
  title,
  sentence,
  tag,
  tagTitle,
  actions,
  tone = '',
}: {
  title: string;
  sentence: ReactNode;
  tag: TagKind;
  tagTitle?: string;
  actions?: ReactNode;
  tone?: 'ok' | 'refused' | 'warn' | 'regent' | '';
}) {
  return (
    <article className={`rg-card rg-card--${tone}`} data-testid="grant-card" style={{ padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'flex-start' }}>
        <h3 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>{title}</h3>
        <Tag kind={tag} title={tagTitle} />
      </div>
      <p style={{ margin: '10px 0 0', fontSize: 16, lineHeight: 1.55, overflowWrap: 'anywhere' }}>{sentence}</p>
      {actions && <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>{actions}</div>}
    </article>
  );
}
