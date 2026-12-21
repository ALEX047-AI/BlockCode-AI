def collatz_length(n):
    steps = 0
    while n != 1:
        if n % 2 == 0:
            n = n // 2
        else:
            n = 3 * n + 1
        steps += 1
    return steps


def longest(limit):
    best_n, best_len = 1, 0
    for n in range(1, limit):
        length = collatz_length(n)
        if length > best_len:
            best_n, best_len = n, length
    return best_n, best_len


print(collatz_length(27))
print(longest(100))
