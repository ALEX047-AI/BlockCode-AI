/** Меню шапки на узких экранах: кнопка-раскрывашка, Escape закрывает и возвращает фокус. */
export function initNav(doc: Document = document): void {
  const btn = doc.querySelector<HTMLButtonElement>('[data-menu-toggle]');
  const nav = doc.getElementById('mainnav');
  if (!btn || !nav) return;
  const set = (open: boolean) => {
    btn.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('is-open', open);
  };
  btn.addEventListener('click', () => set(btn.getAttribute('aria-expanded') !== 'true'));
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') {
      set(false);
      btn.focus();
    }
  });
  doc.addEventListener('click', (e) => {
    const target = e.target as Node | null;
    if (target && !nav.contains(target) && !btn.contains(target)) set(false);
  });
}
