"""Отчёт о просроченных книгах."""


def overdue(catalog, limit_days):
    result = []
    for isbn in sorted(catalog.books):
        book = catalog.books[isbn]
        if book.holder is not None and book.days > limit_days:
            result.append(book)
    return result


def overdue_report(catalog, limit_days):
    lines = ["Просрочено:"]
    for book in overdue(catalog, limit_days):
        lines.append("  " + book.title + " — " + book.holder.name + ", " + str(book.days) + " дн.")
    if len(lines) == 1:
        lines.append("  нет")
    return "\n".join(lines)
