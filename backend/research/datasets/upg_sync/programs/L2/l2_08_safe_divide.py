def safe_divide(a, b):
    try:
        return a / b
    except ZeroDivisionError:
        return None
    finally:
        print("деление", a, b)


def describe(value):
    if value is None:
        return "нет значения"
    if value > 1:
        return "больше единицы"
    return "не больше единицы"


for a, b in [(10, 2), (1, 0), (3, 4)]:
    print(describe(safe_divide(a, b)))
