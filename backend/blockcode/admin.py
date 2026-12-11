"""Администрирование сервера BlockCode: ``python -m blockcode.admin <команда>``.

Команды:
  create-user --email E --name N [--password-stdin]   создать пользователя (облачный режим)
  reset-password --email E                            одноразовый токен сброса пароля (срок — BLOCKCODE_RESET_TTL_MINUTES)
  list-users                                          список пользователей (без хешей)
  assign-local-data --email E                         передать пользователю данные локального режима
  backup --out FILE [--include-secrets-key]           резервная копия каталога данных
  verify-backup FILE                                  проверить архив без восстановления
  restore --from FILE [--force]                       восстановить (backend должен быть остановлен)

Каталог данных — BLOCKCODE_DATA_DIR (как у сервера). Пароли вводятся без эха или из stdin, в журнал
и в вывод не попадают. Токен сброса показывается один раз: в БД хранится только его хеш.
"""

from __future__ import annotations

import argparse
import getpass
import sys
from datetime import UTC, datetime
from pathlib import Path

from .errors import BCError


def _read_password(from_stdin: bool) -> str:
    if from_stdin:
        return sys.stdin.readline().rstrip("\n")
    first = getpass.getpass("Пароль: ")
    second = getpass.getpass("Повторите пароль: ")
    if first != second:
        raise SystemExit("Пароли не совпадают")
    return first


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m blockcode.admin", description="Администрирование BlockCode AI")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("create-user", help="создать пользователя")
    p.add_argument("--email", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--password-stdin", action="store_true", help="прочитать пароль из первой строки stdin")
    p = sub.add_parser("reset-password", help="выдать одноразовый токен сброса пароля")
    p.add_argument("--email", required=True)
    sub.add_parser("list-users", help="список пользователей")
    p = sub.add_parser("assign-local-data", help="передать пользователю данные локального режима")
    p.add_argument("--email", required=True)
    p = sub.add_parser("backup", help="резервная копия каталога данных")
    p.add_argument("--out", required=True, type=Path)
    p.add_argument("--include-secrets-key", action="store_true",
                   help="включить ai_secrets.key (архив тогда раскрывает API-ключи — храните как секрет)")
    p = sub.add_parser("verify-backup", help="проверить архив резервной копии")
    p.add_argument("archive", type=Path)
    p = sub.add_parser("restore", help="восстановить из архива (backend должен быть остановлен)")
    p.add_argument("--from", dest="archive", required=True, type=Path)
    p.add_argument("--force", action="store_true", help="заменить существующую базу (старая сохраняется)")
    args = parser.parse_args(argv)

    from .accounts import service, store
    from .storage import backup

    try:
        if args.command == "create-user":
            user = service.create_user(args.email, _read_password(args.password_stdin), args.name)
            print(f"Пользователь создан: {user.id} {user.email}")
        elif args.command == "reset-password":
            token, expires, user = service.create_reset_token(args.email, created_by="admin")
            until = datetime.fromtimestamp(expires, UTC).isoformat(timespec="minutes")
            print(f"Одноразовый токен сброса для {user.email} (действует до {until}):")
            print(token)
            link = service.reset_link(token)
            if link:
                print(f"Ссылка: {link}")
            else:
                print("Передайте токен пользователю по защищённому каналу: страница /reset, поле «Токен».")
        elif args.command == "list-users":
            for u in store.list_users():
                print(f"{u.id}\t{u.email}\t{u.name}\t{u.created_at}")
        elif args.command == "assign-local-data":
            found = store.find_user_by_email(service.normalize_email(args.email))
            if found is None:
                raise SystemExit("Пользователь не найден")
            n = service.assign_local_data(found.id)
            print(f"Передано проектов: {n}")
        elif args.command == "backup":
            info = backup.create_backup(args.out, include_secrets_key=args.include_secrets_key)
            print(f"Резервная копия: {info.path}")
            for f in info.files:
                print(f"  {f['name']}\t{f['size']} байт\tsha256 {f['sha256']}")
            if not info.includes_secrets_key:
                print("Ключ шифрования ai_secrets.key в архив не включён: сохраните его отдельно, "
                      "иначе ключи server_secret после восстановления не расшифровать.")
        elif args.command == "verify-backup":
            manifest = backup.verify_backup(args.archive)
            print(f"Архив в порядке: создан {manifest['created_at']}, версия {manifest['app_version']}")
        elif args.command == "restore":
            moved = backup.restore_backup(args.archive, force=args.force)
            print("Восстановлено." + (f" Прежние файлы: {moved}" if moved else ""))
    except backup.BackupError as exc:
        print(f"Ошибка: {exc}", file=sys.stderr)
        return 2
    except BCError as exc:
        print(f"Ошибка: {exc.message}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
