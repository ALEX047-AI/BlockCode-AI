"""Исключения: иерархия, несколько обработчиков, else/finally, повторное возбуждение."""


class AppError(Exception):
    pass


class ParseError(AppError):
    pass


class RangeError(AppError):
    pass


def parse_age(text):
    if not text.isdigit():
        raise ParseError("не число: " + text)
    age = int(text)
    if age > 150:
        raise RangeError("слишком большой возраст: " + text)
    return age


def safe_parse(text):
    try:
        age = parse_age(text)
    except ParseError as exc:
        print("  разбор:", exc)
        return None
    except RangeError as exc:
        print("  диапазон:", exc)
        return -1
    else:
        print("  успех")
        return age
    finally:
        print("  проверено:", repr(text))


def strict(text):
    try:
        return parse_age(text)
    except AppError:
        print("  повторное возбуждение")
        raise


for sample in ["42", "abc", "200", "7"]:
    print(sample, "->", safe_parse(sample))
try:
    strict("x1")
except ParseError as exc:
    print("перехвачено снаружи:", type(exc).__name__, exc)
try:
    print(10 / 0)
except ZeroDivisionError as exc:
    print("ZeroDivisionError:", exc)
try:
    [1, 2][5]
except (IndexError, KeyError) as exc:
    print("IndexError:", exc)
