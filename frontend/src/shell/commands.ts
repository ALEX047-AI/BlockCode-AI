/**
 * Реестр команд для палитры (Ctrl K, префикс «>») и горячих клавиш.
 * Студии регистрируют свои команды через registerCommand / useCommand.
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { registerHotkey } from './hotkeys';

export interface Command {
  id: string;
  /** Готовый текст или ключ i18n (если titleKey). */
  title: string;
  titleKey?: boolean;
  /** Категория (ключ i18n или текст), например «Вид», «UPG». */
  category?: string;
  /** Сочетание клавиш в формате hotkeys.ts — регистрируется автоматически. */
  keybinding?: string;
  /** Видимость команды в палитре сейчас. */
  when?: () => boolean;
  /** Причина недоступности (команда видна, но неактивна). */
  disabledReason?: () => string | null;
  run: () => void | Promise<void>;
}

interface CommandsState {
  commands: Record<string, Command>;
}

export const useCommandsStore = create<CommandsState>(() => ({ commands: {} }));

const hotkeyUnsubs = new Map<string, () => void>();

/** Зарегистрировать команду. Возвращает функцию снятия регистрации. */
export function registerCommand(cmd: Command): () => void {
  hotkeyUnsubs.get(cmd.id)?.();
  hotkeyUnsubs.delete(cmd.id);
  useCommandsStore.setState((s) => ({ commands: { ...s.commands, [cmd.id]: cmd } }));
  if (cmd.keybinding) {
    hotkeyUnsubs.set(
      cmd.id,
      registerHotkey(cmd.keybinding, () => {
        const current = useCommandsStore.getState().commands[cmd.id];
        if (!current) return false;
        if (current.when && !current.when()) return false;
        if (current.disabledReason?.()) return true;
        void current.run();
        return true;
      }),
    );
  }
  return () => {
    if (useCommandsStore.getState().commands[cmd.id] !== cmd) return;
    hotkeyUnsubs.get(cmd.id)?.();
    hotkeyUnsubs.delete(cmd.id);
    useCommandsStore.setState((s) => {
      const commands = { ...s.commands };
      delete commands[cmd.id];
      return { commands };
    });
  };
}

export function registerCommands(cmds: Command[]): () => void {
  const offs = cmds.map(registerCommand);
  return () => offs.forEach((f) => f());
}

export function listCommands(): Command[] {
  return Object.values(useCommandsStore.getState().commands);
}

export async function executeCommand(id: string): Promise<boolean> {
  const cmd = useCommandsStore.getState().commands[id];
  if (!cmd) return false;
  if (cmd.when && !cmd.when()) return false;
  if (cmd.disabledReason?.()) return false;
  await cmd.run();
  return true;
}

/** Хук: команда живёт, пока смонтирован компонент. run берётся актуальным. */
export function useCommand(cmd: Command): void {
  const ref = useRef(cmd);
  ref.current = cmd;
  useEffect(
    () =>
      registerCommand({
        ...cmd,
        run: () => ref.current.run(),
        when: cmd.when ? () => ref.current.when?.() ?? true : undefined,
        disabledReason: cmd.disabledReason ? () => ref.current.disabledReason?.() ?? null : undefined,
      }),
    // регистрация по id и сочетанию; остальное читается из ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cmd.id, cmd.keybinding, cmd.title],
  );
}
