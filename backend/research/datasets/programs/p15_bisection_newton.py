"""Численные методы: бисекция и метод Ньютона для корня из числа."""

import math


def bisection(f, low, high, eps):
    iterations = 0
    while high - low > eps:
        iterations += 1
        middle = (low + high) / 2
        if f(low) * f(middle) <= 0:
            high = middle
        else:
            low = middle
        if iterations > 200:
            break
    return (low + high) / 2, iterations


def newton_sqrt(value, eps):
    guess = value if value > 1 else 1.0
    steps = 0
    while True:
        steps += 1
        better = (guess + value / guess) / 2
        if abs(better - guess) < eps:
            return better, steps
        guess = better


def square_minus_two(x):
    return x * x - 2


root, n = bisection(square_minus_two, 0.0, 2.0, 1e-9)
print("бисекция:", round(root, 9), "итераций:", n)
for value in [2, 10, 144, 0.25]:
    approx, steps = newton_sqrt(value, 1e-12)
    print(value, round(approx, 10), steps, abs(approx - math.sqrt(value)) < 1e-9)
