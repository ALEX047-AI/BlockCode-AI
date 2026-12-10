def classify(n, items):
    if n < 0:
        return "отрицательное"
    elif n == 0:
        return "ноль"
    elif 0 < n <= 10:
        return "малое"
    else:
        pass
    flag = n > 100 and n not in items or not items
    empty = items is None
    label = "да" if flag else "нет"
    both = (flag or empty) and n != 5
    if n >= 1000:
        print("много")
    if empty:
        return None
    return label if both else True
