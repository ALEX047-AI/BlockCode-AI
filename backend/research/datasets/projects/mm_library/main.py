"""Библиотека: выдача и возврат книг (многомодульный контрольный проект)."""

from library import build_catalog
from library.errors import LibraryError
from library.report import overdue_report

catalog = build_catalog()


def main():
    member = catalog.register("Анна")
    student = catalog.register_student("Борис", "ИТ-21")
    for isbn in ["111", "222", "999"]:
        try:
            catalog.lend(isbn, member)
            print("выдано", isbn, "->", member.name)
        except LibraryError as exc:
            print("ошибка:", exc)
    try:
        catalog.lend("111", student)
    except LibraryError as exc:
        print("ошибка:", exc)
    catalog.give_back("111", member)
    catalog.lend("111", student)
    print(overdue_report(catalog, 14))
    print(student.describe())


main()
