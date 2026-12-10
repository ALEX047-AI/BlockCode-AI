"""Стадии конвейера: каждая принимает и возвращает список."""

FACTOR = 10


def clean(items):
    result = []
    for item in items:
        text = item.strip()
        if text:
            result.append(text)
    return result


def to_numbers(items):
    result = []
    for item in items:
        if item.lstrip("-").isdigit():
            result.append(int(item))
    return result


def only_positive(items):
    return [x for x in items if x > 0]


def scale(items):
    return [x * FACTOR for x in items]
