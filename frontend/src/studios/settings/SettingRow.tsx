/** SettingRow: подпись и пояснение слева, контрол справа (артборды Set-*). */
import { useId, type ReactNode } from 'react';

export interface SettingRowProps {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Контрол на всю ширину под подписью (списки, карточки тем). */
  wide?: boolean;
}

export function SettingRow({ label, description, children, wide }: SettingRowProps) {
  const id = useId();
  return (
    <div className={`bc-set-row${wide ? ' bc-set-row--wide' : ''}`} role="group" aria-labelledby={id}>
      <div className="bc-set-row__text">
        <div id={id} className="bc-set-row__label">
          {label}
        </div>
        {description && <div className="bc-set-row__desc">{description}</div>}
      </div>
      <div className="bc-set-row__control">{children}</div>
    </div>
  );
}

export function SettingSection({ id, title, children, description }: { id: string; title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="bc-set-section" aria-labelledby={`bc-set-${id}`} data-section={id}>
      <h2 id={`bc-set-${id}`} className="bc-set-section__title">
        {title}
      </h2>
      {description && <p className="bc-set-section__desc">{description}</p>}
      {children}
    </section>
  );
}
