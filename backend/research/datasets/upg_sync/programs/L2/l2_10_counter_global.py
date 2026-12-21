calls = 0


def tracked(x):
    global calls
    calls += 1
    return x * 2


def apply_all(values):
    return [tracked(v) for v in values]


print(apply_all([1, 2, 3]))
print(apply_all(range(4)))
print("Вызовов:", calls)
