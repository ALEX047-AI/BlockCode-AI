/**
 * Пошаговый тур по снимкам IDE (страница «Демонстрация»). Без JavaScript все шаги видны списком;
 * со скриптом — один шаг, кнопки «Назад/Далее», номера шагов и стрелки клавиатуры.
 */
export function clampStep(i: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(Math.max(i, 0), total - 1);
}

export function initTour(doc: Document = document): void {
  for (const tour of doc.querySelectorAll<HTMLElement>('[data-tour]')) {
    const steps = [...tour.querySelectorAll<HTMLElement>('.tour__step')];
    const prev = tour.querySelector<HTMLButtonElement>('[data-tour-prev]');
    const next = tour.querySelector<HTMLButtonElement>('[data-tour-next]');
    const dots = tour.querySelector<HTMLElement>('.tour__dots');
    const status = tour.querySelector<HTMLElement>('.tour__status');
    if (!steps.length || !prev || !next || !dots || !status) continue;
    const fmt = tour.dataset.statusFormat ?? '{n} / {total}';
    const dotLabel = tour.dataset.dotLabel ?? '{n}';
    let current = 0;
    const buttons = steps.map((_, i) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'tour__dot';
      b.textContent = String(i + 1);
      b.setAttribute('aria-label', dotLabel.replace('{n}', String(i + 1)));
      b.addEventListener('click', () => show(i, true));
      dots.append(b);
      return b;
    });
    const show = (i: number, focus = false) => {
      current = clampStep(i, steps.length);
      steps.forEach((s, k) => { s.hidden = k !== current; });
      buttons.forEach((b, k) => {
        if (k === current) b.setAttribute('aria-current', 'step');
        else b.removeAttribute('aria-current');
      });
      prev.disabled = current === 0;
      next.disabled = current === steps.length - 1;
      status.textContent = fmt.replace('{n}', String(current + 1)).replace('{total}', String(steps.length));
      if (focus) steps[current].querySelector<HTMLElement>('h3')?.focus();
    };
    steps.forEach((s) => s.querySelector('h3')?.setAttribute('tabindex', '-1'));
    prev.addEventListener('click', () => show(current - 1, true));
    next.addEventListener('click', () => show(current + 1, true));
    tour.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).closest('a, input, textarea')) return;
      if (e.key === 'ArrowRight') show(current + 1, true);
      if (e.key === 'ArrowLeft') show(current - 1, true);
    });
    tour.dataset.enhanced = '';
    show(0);
  }
}
