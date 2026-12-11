/**
 * Индикатор пользователя облачного режима и выход: кнопка с инициалом и меню «Учётная запись / Выйти».
 * В локальном режиме ничего не рисует. compact — для планшетной и мобильной оболочек (цель касания ≥ 44).
 */
import type { RefObject } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, UserRound } from 'lucide-react';
import { Menu, useMenuAnchor, type MenuEntry } from '../ds';
import { logout, useAuthStore } from './auth';
import { useAt } from './i18n';
import './account.css';

export function initials(name: string, email: string): string {
  const src = name.trim() || email;
  const parts = src.split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : src.slice(0, 1);
  return letters.toUpperCase();
}

export function UserMenu({ compact = false }: { compact?: boolean }) {
  const at = useAt();
  const navigate = useNavigate();
  const status = useAuthStore((s) => s.status);
  const user = useAuthStore((s) => s.user);
  const menu = useMenuAnchor<HTMLButtonElement>();
  if (status !== 'authenticated' || !user) return null;
  const items: MenuEntry[] = [
    { group: user.email, id: 'who' },
    { id: 'account', label: at('user.account'), icon: UserRound, onSelect: () => navigate('/account') },
    { id: 'logout', label: at('user.logout'), icon: LogOut, onSelect: () => void logout() },
  ];
  return (
    <>
      <button
        ref={menu.ref as RefObject<HTMLButtonElement>}
        type="button"
        className={`bc-user-chip${compact ? ' bc-user-chip--touch' : ''}`}
        aria-haspopup="menu"
        aria-expanded={menu.open}
        aria-label={at('user.menu', { name: user.name })}
        title={`${user.name} · ${user.email}`}
        onClick={menu.toggle}
        data-testid="user-menu"
      >
        <span className="bc-user-chip__avatar" aria-hidden="true">{initials(user.name, user.email)}</span>
        {!compact && <span className="bc-user-chip__name bc-ellipsis">{user.name}</span>}
      </button>
      {menu.open && <Menu items={items} onClose={menu.close} position={menu.position} label={at('user.account')} />}
    </>
  );
}
