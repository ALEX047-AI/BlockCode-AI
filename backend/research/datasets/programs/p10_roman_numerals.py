"""Римские числа: перевод в обе стороны с проверкой assert."""

VALUES = [
    (1000, "M"), (900, "CM"), (500, "D"), (400, "CD"),
    (100, "C"), (90, "XC"), (50, "L"), (40, "XL"),
    (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I"),
]


def to_roman(number):
    assert 0 < number < 4000, "число вне диапазона"
    result = ""
    for value, symbol in VALUES:
        while number >= value:
            result += symbol
            number -= value
    return result


def from_roman(text):
    single = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}
    total = 0
    previous = 0
    for ch in reversed(text):
        value = single[ch]
        if value < previous:
            total -= value
        else:
            total += value
            previous = value
    return total


for n in [1, 4, 9, 14, 40, 90, 400, 1994, 2024, 3999]:
    roman = to_roman(n)
    assert from_roman(roman) == n
    print(n, roman)
try:
    to_roman(0)
except AssertionError as exc:
    print("assert:", exc)
